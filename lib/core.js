/**
 * Absel CRM core — all business logic, shared by the Node server and the browser prototype.
 * Storage-agnostic: works on a synchronous key/value store (see createMemoryStore).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AbselCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const SITE_FIELDS = typeof module === "object" && module.exports ? require("../public/site-fields.js") : self.ABSEL_FIELDS;
  const COUNTRY_DATA = (typeof module === "object" && module.exports ? require("../public/countries.js") : self.ABSEL_COUNTRIES) || { list: [], restricted: [] };

  /* ------------------------------------------------------------ constants */
  const STAGES = [
    { id: "new", label: "New", open: true },
    { id: "attempting", label: "Attempting", open: true },
    { id: "contacted", label: "Contacted", open: true },
    { id: "qualified", label: "Qualified", open: true },
    { id: "registered", label: "Account opened", open: true },
    { id: "kyc", label: "KYC verified", open: true },
    { id: "funded", label: "Funded (FTD)", won: true },
    { id: "lost", label: "Lost", closed: true },
    { id: "invalid", label: "Invalid", closed: true },
  ];
  const STAGE_IDX = Object.fromEntries(STAGES.map((s, i) => [s.id, i]));
  const MILESTONES = ["contacted", "qualified", "registered", "kyc", "funded"];
  const OPEN = new Set(STAGES.filter(s => s.open).map(s => s.id));

  const OUTCOMES = [
    { id: "interested", label: "Interested", connected: true },
    { id: "callback", label: "Call back later", connected: true },
    { id: "not_interested", label: "Not interested", connected: true },
    { id: "no_answer", label: "No answer" },
    { id: "busy", label: "Busy / rejected" },
    { id: "switched_off", label: "Switched off" },
    { id: "voicemail", label: "Voicemail" },
    { id: "wrong_number", label: "Wrong number" },
  ];
  const OUTCOME = Object.fromEntries(OUTCOMES.map(o => [o.id, o]));

  const QA_FIELDS = [
    { id: "experience", label: "Trading experience", type: "select", options: ["None", "Under 1 year", "1–3 years", "3+ years"] },
    { id: "capital", label: "Capital to invest", type: "select", options: ["Under $500", "$500–2k", "$2k–10k", "$10k–50k", "$50k+"] },
    { id: "instruments", label: "Wants to trade", type: "multi", options: ["Forex", "Gold", "Indices", "Oil", "Crypto", "Stocks"] },
    { id: "account_type", label: "Account type", type: "select", options: ["STP", "ECN", "Islamic", "Cent", "IB partner", "PAMM / MAM"] },
    { id: "current_broker", label: "Current broker", type: "text" },
    { id: "timeline", label: "Plans to start", type: "select", options: ["Today", "This week", "This month", "Later"] },
    { id: "expected_deposit", label: "Expected first deposit (USD)", type: "number" },
    { id: "objections", label: "Concerns raised", type: "multi", options: ["Regulation / trust", "Spreads & costs", "Deposit methods", "Withdrawal speed", "Leverage", "Platform", "Needs more info", "Partner / family decision", "No time now", "Bad past broker experience"] },
    { id: "questions", label: "What the client asked", type: "textarea" },
    { id: "best_time", label: "Best time to call", type: "text" },
    { id: "language", label: "Preferred language", type: "text" },
  ];

  const DEFAULT_LOST = ["Not interested", "Low budget", "Using another broker", "Trust / regulation concerns", "Unreachable after attempts", "Restricted country", "Duplicate", "Other"];
  // Two workspaces: Sales (calling → verified first deposit) and Marketing (campaigns, broadcasts, communication)
  const ROLES = ["admin", "manager", "agent", "marketing_manager", "marketing", "operations", "compliance", "partnerships"];
  const ROLE_LABELS = { admin: "Admin", manager: "Sales manager", agent: "Sales agent", marketing_manager: "Marketing manager", marketing: "Marketing executive", operations: "Operations", compliance: "Compliance", partnerships: "Partnerships manager" };
  const TRIGGERS = ["lead_created", "lead_assigned", "stage_changed", "call_logged", "no_contact", "inactive", "stage_stuck", "whatsapp_reply", "deposit_submitted", "demo_given", "demo_idle", "bonus_credited", "bonus_expiring", "bonus_ended", "client_registered", "kyc_approved", "kyc_rejected", "deposit_received", "registration_incomplete", "funded_not_trading", "client_dormant", "documents_uploaded", "account_requested", "account_opened", "request_declined", "withdrawal_requested", "withdrawal_paid", "card_payment_failed", "password_changed", "2fa_changed", "joining_bonus_credited", "ftd_bonus_credited", "deposit_bonus_credited"];
  // Account, payment and security events: the client just did something or needs to know now, so these don't wait for quiet hours to end
  const NOW_TRIGGERS = new Set(["joining_bonus_credited", "ftd_bonus_credited", "deposit_bonus_credited", "documents_uploaded", "account_requested", "account_opened", "request_declined", "deposit_submitted", "deposit_received", "withdrawal_requested", "withdrawal_paid", "password_changed", "2fa_changed"]);
  const TIME_TRIGGERS = new Set(["no_contact", "inactive", "stage_stuck", "demo_idle", "bonus_expiring", "registration_incomplete", "funded_not_trading", "client_dormant"]);
  const TEMPLATE_VARS = ["first_name", "last_name", "full_name", "reference", "interest", "country", "city", "agent_name", "agent_phone", "agent_email", "company", "register_url", "login_url", "whatsapp_number", "unsubscribe_url", "demo_login", "demo_server", "download_url", "login", "server", "account_type", "account", "amount", "method", "reason", "retry_url", "verify_url", "reset_url", "bonus_expiry_date", "two_factor_status", "leverage", "balance", "days", "code", "deposit_amount"];
  // What an event may hand to a template. Passwords are never here: no email, WhatsApp message or message log carries one.
  const EVENT_VARS = ["deposit_amount", "amount", "method", "reference", "reason", "account", "login", "server", "account_type", "retry_url", "two_factor_status"];
  // Steps between "interested" and a verified first deposit. Ticking a step with a stage moves the lead forward.
  const CHECKLIST = [
    { id: "account_opened", label: "Trading account opened", stage: "registered", input: "account_id" },
    { id: "docs_uploaded", label: "KYC documents uploaded" },
    { id: "kyc_approved", label: "KYC approved", stage: "kyc" },
    { id: "method_agreed", label: "Deposit method agreed", input: "method" },
    { id: "deposit_promised", label: "Deposit amount and date promised", input: "promise" },
    { id: "funded", label: "First deposit verified", auto: true },
  ];
  const DEPOSIT_METHODS = ["Card", "Bank wire", "USDT", "Skrill", "Neteller", "UnionPay", "Local bank transfer", "Other"];
  const QA_CRITERIA = [
    { id: "opening", label: "Opening and introduction" }, { id: "discovery", label: "Discovery questions" }, { id: "product", label: "Product knowledge" },
    { id: "objections", label: "Handling concerns" }, { id: "close", label: "Clear next step / close" }, { id: "tone", label: "Tone and rapport" },
  ];
  const BREAK_REASONS = ["Lunch", "Prayer", "Short break", "Training", "Meeting", "Other"];
  const CAMPAIGN_CHANNELS = ["Facebook / Instagram", "Google Ads", "TikTok", "YouTube", "Affiliate / IB", "SMS", "Email", "WhatsApp", "SEO / content", "Events", "Other"];
  const COLLECTIONS = ["qs_starts", "settings", "users", "rules", "templates", "automations", "leads", "activities", "tasks", "messages", "jobs", "notifications", "logins",
    "deposits", "files", "dnc", "reviews", "attendance", "callevents", "campaigns", "spend", "broadcasts", "bonuses", "clients", "accounts", "payments",
    "mt5_deals", "mt5_positions", "mt5_unlinked", "mt5_state", "mt5_ops",
    "partners", "ib_plans", "commissions", "ib_clicks", "chats", "chat_messages", "risk_alerts", "tg_users", "tg_campaigns", "ai_reviews", "academy_views"];

  const DEFAULT_SETTINGS = {
    id: "main", company: "Absel Global", register_url: "https://abselglobal.com/portal/#register", login_url: "https://abselglobal.com/portal/",
    site_url: "https://abselglobal.com", whatsapp_number: "447576077989", support_email: "support@abselglobal.com",
    tz_offset_min: 240, sla_minutes: 15, retry_hours: [1, 3, 24, 48, 72], max_attempts: 6,
    fallback: "pool", fallback_cursor: 0, quiet: { enabled: true, start: "21:00", end: "09:00" },
    lost_reasons: DEFAULT_LOST, currency: "USD", require_2fa_roles: [],
    deposit_approval: true, stuck_days: { qualified: 3, registered: 2, kyc: 2 },
    sla_reassign: { enabled: false, minutes: 30, max: 2 },
    recycle: { enabled: false, days: 30, max: 1, reasons: ["Not interested", "Unreachable after attempts", "Low budget", "Other"] },
    broadcast_rate_per_min: 30, broadcast_cap_days: 3, auto_cap: { email: 250, whatsapp: 250 }, broadcast_approval: true,
    mis_email: { enabled: false, recipients: [], hour: 9 }, mis_last_sent: "", defaults_version: 1,
    // Branded email layout (lib/email-layout.js). Empty values fall back to the layout's defaults.
    email_logo_url: "", email: {},
    // Optional journey steps before the client funds with their own money
    // Client area (abselglobal.com/portal). Accounts and money are handled at the licensed broker by operations.
    portal: {
      enabled: true, brand: "Absel Global", require_kyc_for_live: true, second_approval_over: 1000, default_server: "",
      legal_line: "Absel Global is a trading name of Absel Markets, licensed by the Financial Services Commission of Mauritius (licence GB25205423). Client money is held in segregated accounts.",
      risk_warning: "CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. You should consider whether you understand how CFDs work and whether you can afford to take the high risk of losing your money.",
      support_email: "", last_balance_import: null,
      platform_links: { windows: "https://download.mql5.com/cdn/web/metaquotes.software.corp/mt5/mt5setup.exe", ios: "https://apps.apple.com/app/metatrader-5/id413251709", android: "https://play.google.com/store/apps/details?id=net.metaquotes.metatrader5", web: "https://web.metatrader.app/terminal" },
      account_types: [
        { id: "stp", name: "STP", desc: "No commission, spreads from 0.9 pips", min_deposit: 100, leverages: [50, 100, 200, 500], currencies: ["USD"], mt5_group: "", mt5_demo_group: "" },
        { id: "ecn", name: "ECN", desc: "Raw spreads from 0.2 pips, commission from $7 per lot", min_deposit: 100, leverages: [50, 100, 200, 500], currencies: ["USD"], mt5_group: "", mt5_demo_group: "" },
        { id: "islamic", name: "Islamic (swap-free)", desc: "No overnight swaps", min_deposit: 100, leverages: [50, 100, 200], currencies: ["USD"], mt5_group: "", mt5_demo_group: "" },
        { id: "cent", name: "Cent", desc: "Trade small sizes while you learn", min_deposit: 100, leverages: [100, 200, 500], currencies: ["USD"], mt5_group: "", mt5_demo_group: "" },
      ],
      methods: [
        { id: "bank", name: "Bank wire", kind: "bank", deposit: true, withdraw: true, min: 100, max: 0, eta: "1–3 business days", instructions: "Bank details are added by operations in Settings → Client area.", link: "" },
        { id: "card", name: "Visa / Mastercard", kind: "card", deposit: true, withdraw: true, min: 50, max: 10000, eta: "Instant once confirmed", instructions: "Use the secure payment link, then upload the confirmation.", link: "" },
        { id: "usdt", name: "USDT (TRC20)", kind: "crypto", deposit: true, withdraw: true, min: 50, max: 0, eta: "Within 1 hour", instructions: "Wallet address is added by operations in Settings → Client area.", link: "" },
        { id: "skrill", name: "Skrill", kind: "ewallet", deposit: true, withdraw: true, min: 50, max: 0, eta: "Same day", instructions: "", link: "" },
        { id: "neteller", name: "Neteller", kind: "ewallet", deposit: true, withdraw: true, min: 50, max: 0, eta: "Same day", instructions: "", link: "" },
        { id: "upi", name: "UPI", kind: "upi", currency: "INR", deposit: true, withdraw: true, enabled: false, min: 10, max: 0, eta: "Within 2 hours", instructions: "Pay to our UPI ID or scan the QR code. Then enter the UPI ID you paid from and the UTR / transaction ID, and upload the payment screenshot.", link: "", upi_id: "", qr: "" },
        { id: "offline", name: "Offline", kind: "offline", currency: "INR", deposit: true, withdraw: true, enabled: false, min: 50, max: 0, eta: "Same day", instructions: "Our team will call you to arrange the payment.", link: "" },
        { id: "localbank", name: "Local bank transfer", kind: "localbank", currency: "INR", deposit: false, withdraw: true, enabled: false, min: 10, max: 0, eta: "Within 1 business day", instructions: "", link: "" },
      ],
      // USD → INR for UPI / Offline / Local bank: market rate refreshed hourly (or a manual rate), with an optional margin
      fx: { mode: "auto", manual_inr: 0, deposit_margin: 0, withdraw_margin: 0, auto_inr: 0, auto_at: null, auto_source: "" },
    },
    lifecycle: { dormant_days: 30 },
    // MT5 Web API (MT5_MODE=api in .env). Our system never moves money in MT5; account creation stays off until switched on here.
    mt5: { account_creation_enabled: false, auto_demo: false, match_after_hours: 2, money_enabled: false, money_second_over: 500, money_otp_email: "", demo_group: "", demo_server: "AbselMarkets-Demo", demo_inactive_days: 7, client_demo: { balances: [1000, 3000, 5000, 10000], max: 10000, leverages: [50, 100, 200, 500, 1000, 2000], leverage_default: 500 } }, // warn when no MT5 deal shows up this many hours after operations can act
    // IB / partner programme. Symbol groups are matched in order (regular expressions on the MT5 symbol); unmatched → other.
    ib: { enabled: true, payout_min: 50, click_days: 180, agreement_version: "1.0", run_mode: "daily", run_time: "03:00",
      agreement_text: "Absel Global Introducing Broker agreement (version 1.0).\n\n1. You introduce clients to Absel Global; Absel Markets (FSC Mauritius) is the broker.\n2. You are paid the per-lot commission and any CPA in your plan on real trades of the clients you introduced, as calculated by Absel Global. Commission on your own trading or on accounts linked to you is not paid.\n3. You must not give investment advice, promise profits, use the Absel Global brand in paid search without written permission, or promote in restricted countries.\n4. Commission for a month is reviewed after the month ends and paid on request once it is at least $50. Commission obtained by abuse is cancelled.\n5. Either side can end this agreement with 30 days' notice. Approved commission earned before then is still paid.\n\nCompliance must approve this text before use.",
      symbol_groups: [{ group: "metals", pattern: "^(XAU|XAG|XPT|XPD|GOLD|SILVER)" }, { group: "energy", pattern: "^(XBR|XTI|XNG|WTI|BRENT|UKOIL|USOIL|NGAS|NATGAS)" }, { group: "crypto", pattern: "^(BTC|ETH|LTC|XRP|SOL|ADA|DOGE|DOT|BCH|BNB)" }, { group: "indices", pattern: "^(US30|US100|US500|NAS100|USTEC|SPX|DJ30|DJI|GER40|DE40|UK100|JP225|JPN225|AUS200|HK50|FRA40|EU50|STOXX50)" }, { group: "forex", pattern: "^[A-Z]{6}([.#_-]|[a-z]*$)" }] },
    bonus: { enabled: true, amount: 100, require_kyc: true, expiry_days: 30, min_lots: 2, max_profit: 100, monthly_cap: 0, withdraw_needs_deposit: false },
  };

  /* --------------------------------------------------------------- utils */
  const rand = n => { let s = ""; const a = "abcdefghijklmnopqrstuvwxyz0123456789"; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
  const clean = (v, max = 200) => (v == null ? "" : String(v)).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  const lc = v => clean(v).toLowerCase();
  const digits = v => String(v || "").replace(/\D/g, "");
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const arr = v => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
  const sum = a => a.reduce((x, y) => x + (Number(y) || 0), 0);
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const clone = o => JSON.parse(JSON.stringify(o));

  class CrmError extends Error { constructor(msg, code = 400, fields) { super(msg); this.code = code; this.fields = fields; } }

  /* --------------------------------------------------------- memory store */
  function createMemoryStore(persist) {
    const cols = {};
    const c = n => cols[n] || (cols[n] = new Map());
    return {
      all: n => Array.from(c(n).values()),
      get: (n, id) => c(n).get(id) || null,
      put(n, obj, silent) { c(n).set(obj.id, obj); if (!silent && persist) persist(n, "put", obj); return obj; },
      remove(n, id, silent) { const o = c(n).get(id); c(n).delete(id); if (!silent && persist && o) persist(n, "del", o); },
      load(n, list) { list.forEach(o => c(n).set(o.id, o)); },
      size: n => c(n).size,
    };
  }

  /* ------------------------------------------------- TOTP (RFC 6238) */
  function sha1(bytes) {
    const ml = bytes.length * 8, withPad = ((bytes.length + 9 + 63) >> 6) << 6, m = new Uint8Array(withPad);
    m.set(bytes); m[bytes.length] = 0x80; const dv = new DataView(m.buffer); dv.setUint32(withPad - 4, ml >>> 0); dv.setUint32(withPad - 8, Math.floor(ml / 4294967296));
    let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0; const w = new Uint32Array(80);
    for (let i = 0; i < withPad; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4);
      for (let t = 16; t < 80; t++) { const x = w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16]; w[t] = (x << 1) | (x >>> 31); }
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let t = 0; t < 80; t++) {
        const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
        const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
        const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]) >>> 0; e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = tmp;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
    }
    const out = new Uint8Array(20), o = new DataView(out.buffer); [h0, h1, h2, h3, h4].forEach((h, i) => o.setUint32(i * 4, h)); return out;
  }
  function hmacSha1(key, msg) {
    if (key.length > 64) key = sha1(key);
    const k = new Uint8Array(64); k.set(key); const ip = new Uint8Array(64 + msg.length), op = new Uint8Array(84);
    for (let i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; } ip.set(msg, 64); op.set(sha1(ip), 64); return sha1(op);
  }
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  function base32Encode(bytes) { let bits = 0, val = 0, out = ""; for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) out += B32[(val << (5 - bits)) & 31]; return out; }
  function base32Decode(s) { s = String(s || "").toUpperCase().replace(/[^A-Z2-7]/g, ""); let bits = 0, val = 0; const out = []; for (const ch of s) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(out); }
  function totpCode(secret, ms, step = 0) {
    const counter = Math.floor(ms / 30000) + step, msg = new Uint8Array(8); let c = counter;
    for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
    const h = hmacSha1(base32Decode(secret), msg), off = h[19] & 15;
    const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
    return String(bin % 1000000).padStart(6, "0");
  }
  function totpVerify(secret, code, ms) { code = String(code || "").replace(/\s/g, ""); if (!secret || !/^\d{6}$/.test(code)) return false; return [-1, 0, 1].some(st => totpCode(secret, ms, st) === code); }

  /* ================================================================ CRM */
  function createCRM(opts) {
    const store = opts.store;
    const nowFn = opts.now || (() => new Date());
    const onQueue = opts.onQueue || (() => {});
    const nowIso = () => nowFn().toISOString();
    const nowMs = () => nowFn().getTime();
    const SYSTEM = { id: "system", role: "system", name: "System" };

    const settings = () => {
      const s = store.get("settings", "main") || store.put("settings", clone(DEFAULT_SETTINGS));
      for (const k of Object.keys(DEFAULT_SETTINGS)) if (s[k] === undefined) s[k] = clone(DEFAULT_SETTINGS[k]); // older databases
      return s;
    };
    const tz = () => Number(settings().tz_offset_min) || 0;
    const localDay = iso => (iso ? new Date(Date.parse(iso) + tz() * 60000).toISOString().slice(0, 10) : "");
    const localHourDow = iso => { const d = new Date(Date.parse(iso) + tz() * 60000); return [d.getUTCHours(), d.getUTCDay()]; };
    let seq = 0;
    const newId = p => p + nowMs().toString(36) + (seq++ % 1679616).toString(36).padStart(4, "0") + rand(3);
    const refCode = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s; do { s = "AG-"; for (let i = 0; i < 6; i++) s += a[Math.floor(Math.random() * a.length)]; } while (BATCH ? BATCH.refs.has(s) : store.all("leads").some(l => l.reference === s)); return s; };
    // Bulk import: in-memory indexes so each new lead doesn't scan every lead and job (set only inside importLeads)
    let BATCH = null;

    /* ---------- permissions ---------- */
    const isAdmin = u => u.role === "admin" || u.role === "system";
    const isMgr = u => isAdmin(u) || u.role === "manager";                       // sales management
    const isMktMgr = u => isAdmin(u) || u.role === "marketing_manager";
    const isMkt = u => isMktMgr(u) || u.role === "marketing";                    // marketing workspace
    const isSales = u => isMgr(u) || u.role === "agent";                         // can work leads (call, notes, stages)
    const seesAll = u => isMgr(u) || isMkt(u);
    const canComm = u => isMgr(u) || isMktMgr(u);                                // edit automations, see all messages
    const isSalesRole = r => r === "agent" || r === "manager";
    function need(u, check, msg) { if (!u || !check(u)) throw new CrmError(msg || "You don't have access to this.", 403); }
    const canSee = (u, l) => l && (seesAll(u) || isKyc(u) || l.owner_id === u.id);
    function leadFor(u, id, write) {
      const l = store.get("leads", id); if (!canSee(u, l)) throw new CrmError("Lead not found.", 404);
      if (write && !isSales(u)) throw new CrmError("Marketing accounts can view leads but only the sales team can work them.", 403);
      return l;
    }
    const userName = id => (store.get("users", id) || {}).name || (id === "system" ? "System" : id === "client" ? "Client (client area)" : id ? "Former user" : "Unassigned");

    /* ---------- records ---------- */
    function activity(lead, user, type, data, at) {
      const a = { id: newId("A"), lead_id: lead.id, user_id: user ? user.id : "system", type, data: data || {}, created_at: at || nowIso() };
      store.put("activities", a);
      if (type !== "system") { lead.last_activity_at = a.created_at; }
      return a;
    }
    function notify(userId, text, leadId, kind) {
      if (!userId || userId === "system") return;
      store.put("notifications", { id: newId("N"), user_id: userId, text, lead_id: leadId || null, kind: kind || "info", read: false, created_at: nowIso() });
    }
    function saveLead(l) { l.updated_at = nowIso(); rescore(l); store.put("leads", l); return l; }

    /* ---------- scoring ---------- */
    function rescore(l) {
      const p = l.profile || {};
      let s = 0;
      s += { "Under $500": 4, "$500–2k": 12, "$2k–10k": 22, "$10k–50k": 30, "$50k+": 35 }[p.capital] || 0;
      s += { Today: 20, "This week": 14, "This month": 7, Later: 1 }[p.timeline] || 0;
      s += { None: 2, "Under 1 year": 5, "1–3 years": 8, "3+ years": 10 }[p.experience || l.experience] || 0;
      if (Number(p.expected_deposit) >= 1000) s += 8; else if (Number(p.expected_deposit) >= 250) s += 4;
      if (l.connected_calls > 0) s += 8;
      if (l.last_outcome === "interested") s += 10;
      if (l.last_outcome === "not_interested") s -= 20;
      if (l.last_inbound_at) s += 6;
      s += { qualified: 8, registered: 18, kyc: 24, funded: 100 }[l.stage] || 0;
      if (l.attempts >= 4 && !l.connected_calls) s -= 10;
      l.score = Math.max(0, Math.min(100, s));
      l.temperature = !OPEN.has(l.stage) && l.stage !== "funded" ? "cold" : l.score >= 55 ? "hot" : l.score >= 25 ? "warm" : "cold";
    }

    /* ---------- assignment ---------- */
    const openLeadsOf = uid => store.all("leads").filter(l => l.owner_id === uid && OPEN.has(l.stage)).length;
    const eligible = u => u && u.active !== false && u.accepts_leads !== false && isSalesRole(u.role) && !onBreak(u.id);
    const attKey = (uid, iso) => uid + "_" + localDay(iso || nowIso());
    const onBreak = uid => { const a = store.get("attendance", attKey(uid)); return !!(a && arr(a.breaks).some(b => !b.end)); };
    const lastSeen = uid => { const a = store.get("attendance", attKey(uid)); return a ? a.last_at : null; };
    const isOnline = uid => { const t = lastSeen(uid); return !!t && nowMs() - Date.parse(t) < 5 * 60000; };
    function ruleMatches(m, l) {
      m = m || {};
      const chk = (list, val) => !arr(list).length || arr(list).map(lc).includes(lc(val));
      return chk(m.countries, l.country) && chk(m.cities, l.city) && chk(m.areas, l.area) &&
        chk(m.sources, l.utm_source || "direct") && chk(m.interests, l.interest) && chk(m.languages, l.language);
    }
    function choose(agents, method, holder) {
      if (method === "least_loaded") {
        const loads = agents.map(a => [a, openLeadsOf(a.id)]); const min = Math.min(...loads.map(x => x[1]));
        const tied = loads.filter(x => x[1] === min).map(x => x[0]);
        const i = (holder.cursor || 0) % tied.length; holder.cursor = (holder.cursor || 0) + 1; return tied[i];
      }
      const i = (holder.cursor || 0) % agents.length; holder.cursor = i + 1; return agents[i];
    }
    // exclude: user ids to skip (SLA reassignment and recycling hand the lead to someone new); needOnline: only people signed in now
    function pickOwner(l, exclude, needOnline) {
      const ex = new Set(arr(exclude)), ok = u => eligible(u) && !ex.has(u.id) && (!needOnline || isOnline(u.id));
      const rules = store.all("rules").filter(r => r.active !== false).sort((a, b) => (a.priority || 0) - (b.priority || 0));
      for (const r of rules) {
        if (!ruleMatches(r.match, l)) continue;
        const agents = arr(r.agents).map(id => store.get("users", id)).filter(ok);
        if (!agents.length) continue;
        const a = choose(agents, r.method, r); store.put("rules", r);
        return { owner: a, via: "Territory: " + r.name };
      }
      const st = settings();
      if (st.fallback === "round_robin_all" || ex.size) {
        const agents = store.all("users").filter(u => ok(u) && u.role === "agent").sort((a, b) => a.name.localeCompare(b.name));
        if (ex.size && st.fallback !== "round_robin_all") return { owner: null, via: "No other agent available in this territory" };
        if (agents.length) { const h = { cursor: st.fallback_cursor || 0 }; const a = choose(agents, "round_robin", h); st.fallback_cursor = h.cursor; store.put("settings", st); return { owner: a, via: "Round robin (no territory matched)" }; }
      }
      return { owner: null, via: "Unassigned pool (no territory matched)" };
    }
    // o.silent: no per-lead notification (bulk moves send one summary per agent instead)
    function setOwner(l, owner, by, via, o = {}) {
      const prev = l.owner_id;
      l.owner_id = owner ? owner.id : null; l.assigned_at = nowIso();
      activity(l, by, "assign", { from: prev || null, to: l.owner_id, via: via || "" });
      if (owner && !o.silent) notify(owner.id, `New lead assigned: ${l.first_name} ${l.last_name} (${l.country})`, l.id, "lead");
      // move open tasks with the lead
      store.all("tasks").filter(t => t.lead_id === l.id && !t.done_at).forEach(t => { t.owner_id = l.owner_id; store.put("tasks", t); });
    }

    /* ---------- leads ---------- */
    function normalize(d) {
      const u = d.utm || {};
      return {
        first_name: clean(d.first_name ?? d.firstName, 80), last_name: clean(d.last_name ?? d.lastName, 80),
        email: lc(clean(d.email, 160)), dial_code: clean(d.dial_code ?? d.dialCode, 8), phone: clean(d.phone, 30).replace(/[^\d\s-]/g, ""),
        country: clean(d.country, 80), city: clean(d.city, 80), area: clean(d.area, 80), language: clean(d.language, 40),
        interest: clean(d.interest, 80), experience: clean(d.experience, 40), form: clean(d.form, 20) || "manual",
        page_url: clean(d.page_url ?? d.page, 500),
        utm_source: lc(d.utm_source ?? u.utm_source), utm_medium: lc(d.utm_medium ?? u.utm_medium), utm_campaign: clean(d.utm_campaign ?? u.utm_campaign, 160),
        utm_content: clean(d.utm_content ?? u.utm_content, 160), utm_term: clean(d.utm_term ?? u.utm_term, 160),
        gclid: clean(d.gclid ?? u.gclid, 200), fbclid: clean(d.fbclid ?? u.fbclid, 200), ref_code: clean(d.ref_code ?? u.ref, 60),
        ip: clean(d.ip, 64), user_agent: clean(d.user_agent, 300),
      };
    }
    function validate(f, { requireEmail = true } = {}) {
      const e = {};
      if (!f.first_name) e.firstName = "Enter a first name";
      if (!f.last_name) e.lastName = "Enter a last name";
      if (requireEmail && !EMAIL_RE.test(f.email)) e.email = "Enter a valid email";
      if (!requireEmail && f.email && !EMAIL_RE.test(f.email)) e.email = "Enter a valid email";
      const dg = digits(f.phone); if (dg.length < 6 || dg.length > 14) e.phone = "Enter a valid phone number";
      if (!f.country) e.country = "Select a country";
      if (Object.keys(e).length) throw new CrmError("Please check the highlighted fields.", 422, e);
    }
    const phoneKey = (dial, phone) => digits(String(dial || "") + String(phone || "")).slice(-9);

    function createLead(u, data, o = {}) {
      u = u || SYSTEM;
      if (u !== SYSTEM && u.role === "agent" && !o.allowAgent) need(u, isMgr);
      const f = normalize(data); validate(f, { requireEmail: o.requireEmail !== false });
      const at = o.at || nowIso();
      const l = Object.assign(f, {
        id: newId("L"), reference: data.reference && /^AG-[A-Z0-9]{4,8}$/.test(data.reference) && !(BATCH ? BATCH.refs.has(data.reference) : store.all("leads").some(x => x.reference === data.reference)) ? data.reference : refCode(),
        source_type: o.source || "web", stage: "new", owner_id: null, created_at: at, updated_at: at, last_activity_at: at,
        attempts: 0, connected_calls: 0, first_contact_at: null, first_connected_at: null, last_outcome: null,
        reached: {}, profile: {}, tags: arr(data.tags).map(t => clean(t, 30)), dnc: false, consent: data.consent !== false,
        deposit_amount: 0, account_id: "", lost_reason: "", score: 0, temperature: "warm", phone_key: phoneKey(f.dial_code, f.phone),
        sample: !!data.sample, unsubscribed: { email: false, whatsapp: false }, checklist: {}, stage_at: at,
      });
      if (o.batch) { l.batch = clean(o.batch, 80); l.batches = [l.batch]; }
      if (dncMatch(l)) l.dnc = true;
      if (f.experience) l.profile.experience = { "New to trading": "None", "Under 1 year": "Under 1 year", "1–3 years": "1–3 years", "3+ years": "3+ years" }[f.experience] || undefined;
      const dup = BATCH ? [l.email && BATCH.email.get(l.email), l.phone_key.length >= 7 && BATCH.phone.get(l.phone_key)].filter(Boolean).sort((a, b) => a.i - b.i).map(x => store.get("leads", x.id))[0]
        : store.all("leads").find(x => (l.email && x.email === l.email) || (l.phone_key.length >= 7 && x.phone_key === l.phone_key));
      if (dup) l.duplicate_of = dup.id;
      // the same person fills a form again after saying not interested: the new lead goes to the same agent (below), marked
      if (dup && dup.ni && !o.batch && !["import"].includes(o.source)) { l.tags = [...new Set(arr(l.tags).concat(["Came back"]))]; l.came_back_of = dup.id; }
      store.put("leads", l);
      if (BATCH) BATCH.add(l);
      activity(l, u, "created", { source: l.source_type, form: l.form, duplicate_of: l.duplicate_of || null }, at);
      const ibCode = data.ib || data.partner || data.partner_code || (data.utm || {}).ib; // a duplicate keeps its first attribution
      if (ibCode && !l.duplicate_of) ibAttributeLead(l, ibCode, o.source === "portal" ? "registration" : o.source || "link");
      const so = { silent: !!o.silentAssign };
      if (o.owner_id !== undefined && (isMgr(u))) {
        setOwner(l, o.owner_id ? store.get("users", o.owner_id) : null, u, o.via || "Manual", so);
      } else if (dup && dup.owner_id && eligible(store.get("users", dup.owner_id))) {
        setOwner(l, store.get("users", dup.owner_id), SYSTEM, "Same owner as earlier lead " + dup.reference, so);
      } else {
        const p = pickOwner(l); setOwner(l, p.owner, SYSTEM, p.via, so);
      }
      saveLead(l);
      // Imported leads: automations still run (tasks, notifications) but send no email or WhatsApp unless the importer asked for it
      const ev = o.noMessages ? { no_messages: "imported" } : undefined;
      fire("lead_created", l, ev);
      if (l.owner_id) fire("lead_assigned", l, ev);
      if (l.came_back_of) { const d0 = store.get("leads", l.came_back_of);
        activity(l, SYSTEM, "system", { label: `Came back: said not interested on ${localDay(d0.ni.at)} as ${d0.reference}. See that lead for the earlier calls.` });
        activity(d0, SYSTEM, "system", { label: `Came back as a new enquiry ${l.reference} (${l.form || "form"})` }); saveLead(d0);
        if (l.owner_id) notify(l.owner_id, `🔁 ${l.first_name} ${l.last_name} enquired again (said not interested on ${localDay(d0.ni.at)}). Call now.`, l.id, "reply"); }
      return l;
    }

    // Lead added by hand inside the CRM (walk-in, referral, phone enquiry)
    function addLead(u, data) {
      const owner = u.role === "agent" ? u.id : data.owner_id || undefined;
      const l = createLead(isMgr(u) ? u : SYSTEM, Object.assign({ form: "manual" }, data, { sample: false }), { source: "manual", requireEmail: false, owner_id: owner === undefined ? undefined : owner });
      if (u.role === "agent" && l.owner_id !== u.id) { setOwner(l, store.get("users", u.id), u, "Added by agent"); saveLead(l); }
      return l;
    }

    const EDITABLE = ["first_name", "last_name", "email", "dial_code", "phone", "country", "city", "area", "language", "interest", "account_id", "dnc", "tags", "consent"];
    const MKT_EDITABLE = ["dnc", "consent"];
    function updateLead(u, id, patch) {
      const l = leadFor(u, id), changes = [];
      const keys = isSales(u) ? EDITABLE : MKT_EDITABLE;
      if (!isSales(u) && (Object.keys(patch).some(k => !MKT_EDITABLE.includes(k) && k !== "unsubscribed") || patch.profile)) throw new CrmError("Marketing accounts can only change contact permissions.", 403);
      for (const k of keys) if (patch[k] !== undefined) {
        let v = patch[k];
        if (k === "dnc" || k === "consent") v = !!v;
        else if (k === "tags") v = arr(v).map(t => clean(t, 30)).filter(Boolean); else v = k === "email" ? lc(v) : clean(v, 160);
        if (JSON.stringify(v) !== JSON.stringify(l[k])) { changes.push({ field: k, from: l[k] === undefined ? "" : l[k], to: v }); l[k] = v; }
      }
      if (patch.unsubscribed) {
        l.unsubscribed = l.unsubscribed || {};
        for (const ch of ["email", "whatsapp"]) if (patch.unsubscribed[ch] !== undefined && !!patch.unsubscribed[ch] !== !!l.unsubscribed[ch]) { changes.push({ field: "unsubscribed." + ch, from: !!l.unsubscribed[ch], to: !!patch.unsubscribed[ch] }); l.unsubscribed[ch] = !!patch.unsubscribed[ch]; }
      }
      if (patch.profile) mergeProfile(l, patch.profile);
      if (changes.some(c => c.field === "email") && l.email && !EMAIL_RE.test(l.email)) throw new CrmError("Enter a valid email.", 422, { email: "Enter a valid email" });
      l.phone_key = phoneKey(l.dial_code, l.phone);
      const dncChange = changes.find(c => c.field === "dnc");
      if (dncChange) { if (l.dnc) addDncFor(l, u, "Marked on lead " + l.reference); else removeDncFor(l); }
      if (changes.length) activity(l, u, "edit", { fields: changes.map(c => c.field), changes: changes.map(c => ({ field: c.field, from: String(c.from).slice(0, 120), to: String(c.to).slice(0, 120) })) });
      return saveLead(l);
    }
    function mergeProfile(l, p) {
      l.profile = l.profile || {};
      for (const f of QA_FIELDS) {
        const v = p[f.id]; if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) continue;
        l.profile[f.id] = f.type === "multi" ? arr(v).map(x => clean(x, 60)) : f.type === "number" ? Number(v) || 0 : clean(v, f.type === "textarea" ? 2000 : 160);
      }
      if (l.profile.language && !l.language) l.language = l.profile.language;
    }

    function setStage(l, u, stage, o = {}) {
      if (!STAGE_IDX.hasOwnProperty(stage)) throw new CrmError("Unknown stage.");
      const from = l.stage; if (from === stage) return false;
      if (stage === "lost" && !o.lost_reason) throw new CrmError("Choose a lost reason.", 422, { lost_reason: "Required" });
      // A first deposit only counts once a manager verifies it (Settings → deposit approval)
      if (stage === "funded" && !o.fromDeposit && u.id !== "system" && u.role !== "system") {
        if (settings().deposit_approval && !isMgr(u)) throw new CrmError("Submit the first deposit for verification instead. A manager confirms it before the lead counts as funded.", 403);
        const amt = Math.max(0, Number(o.deposit_amount) || 0);
        const dep = makeDeposit(l, u, { amount: amt, method: o.deposit_method || "", tx_ref: o.tx_ref || "", deposited_at: o.at, note: "Recorded by a manager when moving the stage" });
        dep.status = "verified"; dep.verified_by = u.id; dep.verified_at = nowIso(); store.put("deposits", dep);
        o = Object.assign({}, o, { deposit_amount: amt });
      }
      l.stage = stage; const at = o.at || nowIso(); l.stage_at = at;
      if (STAGES[STAGE_IDX[stage]].open || stage === "funded") {
        for (const m of MILESTONES) if (STAGE_IDX[m] <= STAGE_IDX[stage] && !l.reached[m]) l.reached[m] = at;
      }
      l.checklist = l.checklist || {};
      CHECKLIST.filter(c => c.stage && STAGE_IDX[c.stage] <= STAGE_IDX[stage] && (STAGES[STAGE_IDX[stage]].open || stage === "funded") && !l.checklist[c.id]).forEach(c => { l.checklist[c.id] = { at, by: u.id }; });
      if (stage === "lost") l.lost_reason = clean(o.lost_reason, 80);
      if (stage === "funded") { if (o.deposit_amount) l.deposit_amount = Math.max(0, Number(o.deposit_amount) || 0); l.funded_at = l.funded_at || at; l.checklist.funded = l.checklist.funded || { at, by: u.id }; l.deposit_pending = false; }
      if (stage === "registered" && o.account_id) { l.account_id = clean(o.account_id, 40); l.checklist.account_opened.value = l.account_id; }
      if (!OPEN.has(stage)) store.all("tasks").filter(t => t.lead_id === l.id && !t.done_at).forEach(t => { t.done_at = at; t.outcome = "cancelled"; store.put("tasks", t); });
      // Not interested bucket: out of the agent's lists and work queues until the person shows interest again (comeBack)
      if (stage === "lost" && isNotInterested(l.lost_reason)) { l.ni = { at, by: u.id, owner_id: l.owner_id || null, from_stage: from }; l.next_follow_up_at = null; }
      else if (l.ni && stage !== "lost") { l.ni_history = arr(l.ni_history).concat([Object.assign({}, l.ni, { back_at: at, why: clean(o.note, 120) || "Stage changed to " + stage })]).slice(-10); delete l.ni; }
      activity(l, u, "stage", { from, to: stage, reason: l.lost_reason && stage === "lost" ? l.lost_reason : "", deposit: stage === "funded" ? l.deposit_amount : undefined, note: clean(o.note, 500) }, at);
      if (stage === "funded" && l.owner_id && u.id !== l.owner_id) notify(l.owner_id, `🎉 ${l.first_name} ${l.last_name} funded`, l.id, "win");
      if (stage === "funded") convertBonuses(l);
      return from;
    }
    function changeStage(u, id, stage, o = {}) {
      const l = leadFor(u, id, true); const from = setStage(l, u, stage, o);
      saveLead(l); if (from !== false) fire("stage_changed", l, { from, to: stage });
      return l;
    }

    function assignLeads(u, ids, ownerId) {
      need(u, isMgr, "Only managers can reassign leads.");
      const owner = ownerId ? store.get("users", ownerId) : null;
      if (ownerId && (!owner || owner.active === false)) throw new CrmError("Choose an active team member.");
      let n = 0;
      for (const id of arr(ids)) { const l = store.get("leads", id); if (!l || l.owner_id === (owner ? owner.id : null)) continue; setOwner(l, owner, u, "Manual"); saveLead(l); if (owner) fire("lead_assigned", l); n++; }
      return { updated: n };
    }
    function reassignPool(u) {
      need(u, isMgr);
      let n = 0;
      store.all("leads").filter(l => !l.owner_id && OPEN.has(l.stage)).forEach(l => { const p = pickOwner(l); if (p.owner) { setOwner(l, p.owner, u, p.via); saveLead(l); fire("lead_assigned", l); n++; } });
      return { assigned: n };
    }
    function bulkStage(u, ids, stage, o) { need(u, isMgr); let n = 0; for (const id of arr(ids)) { try { changeStage(u, id, stage, o); n++; } catch (e) { if (e.code !== 404) throw e; } } return { updated: n }; }
    function deleteLeads(u, ids) {
      need(u, isAdmin, "Only admins can delete leads.");
      for (const id of arr(ids)) {
        ["activities", "tasks", "messages", "jobs", "notifications", "deposits", "files", "reviews", "callevents"].forEach(c => store.all(c).filter(x => x.lead_id === id).forEach(x => store.remove(c, x.id)));
        store.remove("leads", id);
      }
      return { deleted: arr(ids).length };
    }

    /* ---------- Not interested bucket ----------
       A lead marked "Not interested" (call result or lost reason) leaves the agent's lists, follow-ups and work queue; it stays
       findable by search and under "Not interested". When the person shows interest again (registers, writes on WhatsApp,
       calls in, fills a website form) it comes back to the same agent, reopened, with a "call now" follow-up and an alert. */
    const isNotInterested = r => /not\s*interested/i.test(String(r || ""));
    function comeBack(l, why, by) {
      if (!l || !l.ni) return false;
      const at = nowIso(), ni = l.ni;
      if (l.stage === "lost") { const from = setStage(l, by || SYSTEM, l.connected_calls ? "contacted" : "new", { note: "Came back: " + why, at }); l.lost_reason = ""; if (from !== false) fire("stage_changed", l, { from, to: l.stage }); }
      if (l.ni) { l.ni_history = arr(l.ni_history).concat([Object.assign({}, ni, { back_at: at, why })]).slice(-10); delete l.ni; }
      const owner = store.get("users", l.owner_id || ni.owner_id);
      if (owner && eligible(owner)) { if (l.owner_id !== owner.id) setOwner(l, owner, SYSTEM, "Came back to the agent who spoke to them"); }
      else { const p = pickOwner(l); setOwner(l, p.owner, SYSTEM, p.via); }
      l.tags = [...new Set(arr(l.tags).concat(["Came back"]))];
      activity(l, by || SYSTEM, "system", { label: `Came back from Not interested (${why}). Marked not interested ${localDay(ni.at)}` });
      if (l.owner_id) { createTaskFor(l, SYSTEM, { type: "call", title: "Came back — call now", due_at: at, note: why + `. Said not interested on ${localDay(ni.at)}.` });
        notify(l.owner_id, `🔁 ${l.first_name} ${l.last_name} is interested again: ${why}. Call now.`, l.id, "reply"); }
      saveLead(l); return true;
    }
    function reopenNotInterested(u, id) {
      const l = leadFor(u, id, true); if (!l.ni) throw new CrmError("This lead isn't in Not interested.");
      comeBack(l, "Reopened by " + u.name, u); return l;
    }
    /* ---------- calls ---------- */
    function logCall(u, id, c) {
      const l = leadFor(u, id, true), o = OUTCOME[c.outcome];
      if (!o) throw new CrmError("Choose a call outcome.", 422, { outcome: "Required" });
      const at = c.at || nowIso();
      const qa = {}; if (c.qa) { const tmp = { profile: {} }; mergeProfile(tmp, c.qa); Object.assign(qa, tmp.profile); }
      // An agent closing a deposit on the call submits it for verification instead of moving the stage
      let depositReq = null;
      if (c.stage === "funded" && settings().deposit_approval && !isMgr(u)) { depositReq = { amount: c.deposit_amount, method: c.deposit_method, tx_ref: c.tx_ref, account_id: c.account_id, proof_file_id: c.proof_file_id, note: "Submitted from a call" }; c = Object.assign({}, c, { stage: undefined }); }
      if (depositReq && !(Number(depositReq.amount) > 0)) throw new CrmError("Enter the deposit amount.", 422, { deposit_amount: "Required" });
      const callAct = activity(l, u, "call", { outcome: o.id, connected: !!o.connected, duration_sec: Math.max(0, Math.min(36000, Number(c.duration_sec) || 0)), notes: clean(c.notes, 3000), qa, direction: "out" }, at);
      attachCallEvent(callAct, l, u);
      l.attempts = (l.attempts || 0) + 1; l.last_outcome = o.id; l.last_call_at = at;
      if (!l.first_contact_at) l.first_contact_at = at;
      if (o.connected) { l.connected_calls = (l.connected_calls || 0) + 1; if (!l.first_connected_at) l.first_connected_at = at; }
      mergeProfile(l, qa);
      // close the call task this call answers
      const open = store.all("tasks").filter(t => t.lead_id === l.id && !t.done_at && t.type === "call").sort((a, b) => a.due_at.localeCompare(b.due_at));
      if (open[0] && Date.parse(open[0].due_at) <= Date.parse(at) + 12 * 3600e3) { open[0].done_at = at; open[0].outcome = o.id; store.put("tasks", open[0]); }
      // automatic stage movement
      let from = false;
      const st = settings();
      if (c.stage && c.stage !== l.stage) from = setStage(l, u, c.stage, { lost_reason: c.lost_reason, deposit_amount: c.deposit_amount, account_id: c.account_id, at });
      else if (o.id === "wrong_number") from = setStage(l, u, "invalid", { at });
      else if (o.id === "not_interested") from = setStage(l, u, "lost", { lost_reason: c.lost_reason || "Not interested", at });
      else if (o.id === "interested" && STAGE_IDX[l.stage] < STAGE_IDX.qualified) from = setStage(l, u, "qualified", { at });
      else if (o.connected && STAGE_IDX[l.stage] < STAGE_IDX.contacted) from = setStage(l, u, "contacted", { at });
      else if (!o.connected && l.stage === "new") from = setStage(l, u, "attempting", { at });
      // next step
      if (c.next && c.next.due_at && !l.ni) createTaskFor(l, u, { type: c.next.type || "call", title: c.next.title || (o.id === "callback" ? "Call back" : "Follow up"), due_at: c.next.due_at, note: c.next.note });
      else if (!o.connected && OPEN.has(l.stage) && !l.connected_calls) {
        const sched = arr(st.retry_hours).map(Number).filter(n => n > 0);
        if (l.attempts < (st.max_attempts || 6) && sched.length) {
          const h = sched[Math.min(l.attempts - 1, sched.length - 1)];
          createTaskFor(l, SYSTEM, { type: "call", title: `Retry call (attempt ${l.attempts + 1})`, due_at: new Date(Date.parse(at) + h * 3600e3).toISOString(), auto: true });
        } else if (l.attempts >= (st.max_attempts || 6) && l.owner_id) notify(l.owner_id, `${l.first_name} ${l.last_name}: ${l.attempts} attempts without answer. Consider marking as lost.`, l.id, "warn");
      }
      saveLead(l);
      if (from !== false) fire("stage_changed", l, { from, to: l.stage });
      fire("call_logged", l, { outcome: o.id });
      if (depositReq) submitDeposit(u, l.id, depositReq);
      return l;
    }
    function addNote(u, id, text) {
      const l = leadFor(u, id, true); const t = clean(text, 3000); if (!t) throw new CrmError("Write a note first.");
      activity(l, u, "note", { text: t }); saveLead(l); return l;
    }

    /* ---------- tasks ---------- */
    function createTaskFor(l, u, t) {
      const due = Date.parse(t.due_at); if (isNaN(due)) throw new CrmError("Choose a valid date and time.", 422, { due_at: "Invalid" });
      const task = { id: newId("T"), lead_id: l.id, owner_id: l.owner_id, type: ["call", "whatsapp", "email", "meeting"].includes(t.type) ? t.type : "call", title: clean(t.title, 120) || "Follow up", note: clean(t.note, 500), due_at: new Date(due).toISOString(), done_at: null, outcome: "", created_by: u.id, created_at: nowIso(), auto: !!t.auto };
      store.put("tasks", task);
      l.next_follow_up_at = nextDue(l.id);
      return task;
    }
    const nextDue = leadId => { const t = store.all("tasks").filter(x => x.lead_id === leadId && !x.done_at).sort((a, b) => a.due_at.localeCompare(b.due_at))[0]; return t ? t.due_at : null; };
    function createTask(u, leadId, t) { const l = leadFor(u, leadId, true); const task = createTaskFor(l, u, t); activity(l, u, "task", { title: task.title, due_at: task.due_at, type: task.type }); saveLead(l); return task; }
    function completeTask(u, taskId, outcome) {
      const t = store.get("tasks", taskId); if (!t) throw new CrmError("Task not found.", 404);
      const l = leadFor(u, t.lead_id, true); t.done_at = nowIso(); t.outcome = clean(outcome, 60) || "done"; store.put("tasks", t);
      l.next_follow_up_at = nextDue(l.id); saveLead(l); return t;
    }
    /* ---------- Follow-up reminders: a popup on the agent's screen 5 minutes before and when a follow-up is due ----------
       Only the agent's own open follow-ups (calls, WhatsApp, email, meetings), up to 12 hours overdue. "Remind me later"
       snoozes it; "Got it" before the time shows it again at the time; at or after the time it stops. Rescheduling resets it. */
    const REMIND_BEFORE_MS = 5 * 60000;
    function dueReminders(u) {
      if (!u || !isSales(u)) return { now: nowIso(), rows: [] };
      const now = nowMs();
      const rows = store.all("tasks").filter(t => t.owner_id === u.id && !t.done_at && t.due_at && !(store.get("leads", t.lead_id) || {}).ni).filter(t => {
        const due = Date.parse(t.due_at); if (isNaN(due) || due - now > REMIND_BEFORE_MS || now - due > 12 * 3600e3) return false;
        const r = t.reminder || {}; if (r.for !== t.due_at) return true; // never shown for this time yet
        if (r.dismissed) return false; if (r.snooze_until && Date.parse(r.snooze_until) > now) return false;
        if (r.seen_early && now < due) return false; // shown 5 min before; comes back at the time
        return true;
      }).sort((a, b) => a.due_at.localeCompare(b.due_at)).slice(0, 5);
      return { now: nowIso(), rows: rows.map(t => { const l = store.get("leads", t.lead_id); if (!l || !canSee(u, l)) return null;
        const o = OUTCOMES.find(z => z.id === l.last_outcome);
        return { id: t.id, type: t.type, title: t.title, note: t.note || "", due_at: t.due_at, auto: !!t.auto, lead: Object.assign(brief(l), { email: l.email, first_name: l.first_name }), last: l.last_call_at ? { at: l.last_call_at, outcome: o ? o.label : l.last_outcome || "", attempts: l.attempts || 0 } : null }; }).filter(Boolean) };
    }
    // action: "ack" (Got it), "snooze" (minutes), "dismiss"
    function reminderAction(u, taskId, action, minutes) {
      const t = store.get("tasks", taskId); if (!t || t.owner_id !== u.id) throw new CrmError("Follow-up not found.", 404);
      const r = t.reminder && t.reminder.for === t.due_at ? t.reminder : { for: t.due_at }, early = nowMs() < Date.parse(t.due_at);
      if (action === "snooze") { const m = Math.max(5, Math.min(240, Number(minutes) || 10)); r.snooze_until = new Date(nowMs() + m * 60000).toISOString(); r.seen_early = false; }
      else if (action === "ack" && early) r.seen_early = true;
      else r.dismissed = true;
      r.at = nowIso(); t.reminder = r; store.put("tasks", t); return { ok: true };
    }
    function rescheduleTask(u, taskId, dueAt) {
      const t = store.get("tasks", taskId); if (!t) throw new CrmError("Task not found.", 404); const l = leadFor(u, t.lead_id, true);
      const d = Date.parse(dueAt); if (isNaN(d)) throw new CrmError("Choose a valid date and time."); t.due_at = new Date(d).toISOString(); store.put("tasks", t);
      l.next_follow_up_at = nextDue(l.id); saveLead(l); return t;
    }
    function listTasks(u, f = {}) {
      const now = nowIso(), today = localDay(now);
      let rows = store.all("tasks").filter(t => { const l = store.get("leads", t.lead_id); return l && canSee(u, l) && (t.done_at || !l.ni); });
      if (f.owner === "me" || u.role === "agent") rows = rows.filter(t => t.owner_id === u.id);
      else if (f.owner) rows = rows.filter(t => t.owner_id === f.owner);
      if (f.status === "done") rows = rows.filter(t => t.done_at); else rows = rows.filter(t => !t.done_at);
      if (f.status === "overdue") rows = rows.filter(t => t.due_at < now);
      if (f.status === "today") rows = rows.filter(t => localDay(t.due_at) === today);
      rows.sort((a, b) => (f.status === "done" ? b.done_at.localeCompare(a.done_at) : a.due_at.localeCompare(b.due_at)));
      return rows.slice(0, 500).map(t => { const l = store.get("leads", t.lead_id); return Object.assign({}, t, { lead: brief(l), owner_name: userName(t.owner_id), overdue: !t.done_at && t.due_at < now }); });
    }
    const stageSince = l => l.stage_at || (l.reached && l.reached[l.stage]) || l.created_at;
    const brief = l => l && { id: l.id, reference: l.reference, name: l.first_name + " " + l.last_name, dial_code: l.dial_code, phone: l.phone, country: l.country, city: l.city, stage: l.stage, temperature: l.temperature, score: l.score, interest: l.interest };

    /* ---------- work queue ---------- */
    function queue(u) {
      const now = nowIso(), today = localDay(now), mine = l => l.owner_id === u.id && OPEN.has(l.stage);
      const leads = store.all("leads").filter(mine);
      const tasks = store.all("tasks").filter(t => !t.done_at && t.owner_id === u.id && !(store.get("leads", t.lead_id) || {}).ni);
      const taskRow = t => Object.assign({}, t, { lead: brief(store.get("leads", t.lead_id)) });
      const overdue = tasks.filter(t => t.due_at < now).sort((a, b) => a.due_at.localeCompare(b.due_at)).map(taskRow).filter(t => t.lead);
      const dueToday = tasks.filter(t => t.due_at >= now && localDay(t.due_at) === today).sort((a, b) => a.due_at.localeCompare(b.due_at)).map(taskRow).filter(t => t.lead);
      const fresh = leads.filter(l => !l.attempts).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(l => Object.assign(brief(l), { created_at: l.created_at, wait_min: Math.round((nowMs() - Date.parse(l.created_at)) / 60000) }));
      const withTask = new Set(tasks.map(t => t.lead_id));
      const hot = leads.filter(l => l.temperature === "hot" && !withTask.has(l.id)).sort((a, b) => b.score - a.score).slice(0, 20).map(l => Object.assign(brief(l), { last_activity_at: l.last_activity_at }));
      const replies = leads.filter(l => l.last_inbound_at && (!l.last_call_at || l.last_inbound_at > l.last_call_at)).map(l => Object.assign(brief(l), { last_inbound_at: l.last_inbound_at }));
      const jq = journeyQueue(u);
      const order = [].concat(overdue.map(t => ({ lead_id: t.lead_id, why: "Overdue: " + t.title, task_id: t.id })), fresh.map(l => ({ lead_id: l.id, why: "New lead waiting " + l.wait_min + " min" })),
        jq.bonus_profit.map(l => ({ lead_id: l.id, why: l.why })), jq.bonus_expiring.map(l => ({ lead_id: l.id, why: l.why })),
        replies.map(l => ({ lead_id: l.id, why: "Replied on WhatsApp" })), dueToday.filter(t => Date.parse(t.due_at) <= nowMs() + 30 * 60000).map(t => ({ lead_id: t.lead_id, why: t.title, task_id: t.id })), hot.map(l => ({ lead_id: l.id, why: "Hot lead" })), jq.demo_idle.map(l => ({ lead_id: l.id, why: l.why })));
      const seen = new Set(), dial = order.filter(x => !seen.has(x.lead_id) && seen.add(x.lead_id));
      const calls = store.all("activities").filter(a => a.user_id === u.id && a.type === "call" && localDay(a.created_at) === today);
      return {
        overdue, today: dueToday, fresh, hot, replies, dial, journey: jq,
        stats: { calls: calls.length, connected: calls.filter(a => a.data.connected).length, talk_min: Math.round(sum(calls.map(a => a.data.duration_sec)) / 60), open_leads: leads.length, sla_minutes: settings().sla_minutes },
      };
    }

    /* ---------- lead list / detail ---------- */
    // The Leads list filters, without paging (bulk tools act on every matching lead)
    function filterLeads(u, f = {}) {
      const now = nowIso(), q = lc(f.q);
      let rows = store.all("leads").filter(l => canSee(u, l));
      if (f.owner === "me") rows = rows.filter(l => l.owner_id === u.id);
      else if (f.owner === "none") rows = rows.filter(l => !l.owner_id);
      else if (f.owner && isMgr(u)) rows = rows.filter(l => l.owner_id === f.owner);
      if (f.stage === "open") rows = rows.filter(l => OPEN.has(l.stage)); else if (f.stage === "ni") rows = rows.filter(l => l.ni); else if (f.stage) rows = rows.filter(l => arr(f.stage).includes(l.stage));
      else if (!q) rows = rows.filter(l => !l.ni); // "All stages" leaves out Not interested; a search still finds them
      if (f.country) rows = rows.filter(l => l.country === f.country);
      if (f.city) rows = rows.filter(l => lc(l.city) === lc(f.city));
      if (f.source) rows = rows.filter(l => (l.utm_source || "direct") === f.source);
      if (f.temperature) rows = rows.filter(l => l.temperature === f.temperature);
      if (f.interest) rows = rows.filter(l => l.interest === f.interest);
      if (f.from) rows = rows.filter(l => localDay(l.created_at) >= f.from);
      if (f.to) rows = rows.filter(l => localDay(l.created_at) <= f.to);
      if (f.untouched) rows = rows.filter(l => !l.attempts && OPEN.has(l.stage));
      if (f.batch) rows = rows.filter(l => arr(l.batches).includes(f.batch) || l.batch === f.batch);
      if (f.movable) { const ws = workedSets(); rows = rows.filter(l => !protectReason(l, ws)); }
      if (f.overdue) { const od = new Set(store.all("tasks").filter(t => !t.done_at && t.due_at < now).map(t => t.lead_id)); rows = rows.filter(l => od.has(l.id)); }
      if (q) rows = rows.filter(l => [l.first_name + " " + l.last_name, l.email, l.dial_code + l.phone, l.phone, l.reference, l.city, l.account_id].join(" ").toLowerCase().includes(q) || (digits(q).length >= 5 && l.phone_key.includes(digits(q).slice(-9))));
      return rows;
    }
    function listLeads(u, f = {}) {
      let rows = filterLeads(u, f);
      const key = { created: "created_at", name: "first_name", score: "score", activity: "last_activity_at", followup: "next_follow_up_at", stage: "stage" }[f.sort] || "created_at";
      const dir = f.dir === "asc" ? 1 : -1;
      rows.sort((a, b) => { const x = a[key] ?? "", y = b[key] ?? ""; if (key === "stage") return (STAGE_IDX[x] - STAGE_IDX[y]) * dir; return (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * dir || b.created_at.localeCompare(a.created_at); });
      const size = Math.min(200, Math.max(10, Number(f.pageSize) || 50)), page = Math.max(1, Number(f.page) || 1);
      return {
        total: rows.length, page, pageSize: size, ni_count: store.all("leads").filter(l => l.ni && canSee(u, l) && (f.owner !== "me" || l.owner_id === u.id)).length,
        rows: rows.slice((page - 1) * size, page * size).map(l => ({ id: l.id, ni: !!l.ni, reference: l.reference, first_name: l.first_name, last_name: l.last_name, email: l.email, dial_code: l.dial_code, phone: l.phone, country: l.country, city: l.city, interest: l.interest, stage: l.stage, temperature: l.temperature, score: l.score, owner_id: l.owner_id, owner_name: userName(l.owner_id), utm_source: l.utm_source || "direct", utm_campaign: l.utm_campaign, created_at: l.created_at, last_activity_at: l.last_activity_at, next_follow_up_at: l.next_follow_up_at, attempts: l.attempts, duplicate_of: l.duplicate_of || null, dnc: l.dnc, sample: l.sample, client: !!l.client_id, lifecycle: lifecycleOf(l), qs: l.qs ? { step: l.qs.step, at: l.qs.at } : null })),
      };
    }
    function getLead(u, id) {
      const l = leadFor(u, id);
      const acts = store.all("activities").filter(a => a.lead_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)).map(a => Object.assign({}, a, { user_name: userName(a.user_id) }));
      const msgs = store.all("messages").filter(m => m.lead_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at));
      const tasks = store.all("tasks").filter(t => t.lead_id === id).sort((a, b) => (a.done_at ? 1 : 0) - (b.done_at ? 1 : 0) || a.due_at.localeCompare(b.due_at));
      const dups = store.all("leads").filter(x => x.id !== l.id && ((l.email && x.email === l.email) || (l.phone_key.length >= 7 && x.phone_key === l.phone_key))).map(x => Object.assign(brief(x), { visible: canSee(u, x) }));
      const owner = store.get("users", l.owner_id);
      const waOpen = l.last_inbound_at && nowMs() - Date.parse(l.last_inbound_at) < 24 * 3600e3;
      const deposits = store.all("deposits").filter(d => d.lead_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(depositRow);
      const files = store.all("files").filter(f => f.lead_id === id).map(f => ({ id: f.id, name: f.name, type: f.type, size: f.size, kind: f.kind, created_at: f.created_at, by: userName(f.created_by) }));
      if (unreadLead(l) && l.owner_id === u.id) { l.inbox_seen_at = nowIso(); store.put("leads", l); }
      return { lead: clone(l), owner: owner ? { id: owner.id, name: owner.name, phone: owner.phone, email: owner.email } : null, activities: acts, messages: msgs, tasks, duplicates: dups, whatsapp_window_open: !!waOpen, deposits, files, can_work: isSales(u), next_step: nextStep(l), bonuses: bonusForLead(id), bonus_eligibility: isSales(u) && l.stage !== "funded" ? bonusEligibility(u, id) : null, journey: journeyFlags(l), bonus_settings: bonusCfg(), portal: portalSummaryForLead(l, u), lifecycle: lifecycleForLead(l), stage_days: Math.round((nowMs() - Date.parse(stageSince(l))) / 864e5 * 10) / 10 };
    }

    /* ---------- messages ---------- */
    function vars(l, ev) {
      const s = settings(), o = store.get("users", l.owner_id) || {}, demo = l.demo || {}, links = portalCfg().platform_links || {};
      const accs = l.client_id ? store.all("accounts").filter(a => a.client_id === l.client_id && a.status === "open" && a.kind === "live").sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at))) : [];
      const bonus = store.all("bonuses").filter(b => b.lead_id === l.id && b.expires_at).sort((a, b) => String(b.expires_at).localeCompare(String(a.expires_at)))[0];
      const fromEvent = {}; EVENT_VARS.forEach(k => { if (ev && ev[k] != null) fromEvent[k] = ev[k]; });
      return Object.assign({ first_name: l.first_name, last_name: l.last_name, full_name: (l.first_name + " " + l.last_name).trim(), reference: l.reference, interest: l.interest, country: l.country, city: l.city, agent_name: o.name || "Your account specialist", agent_phone: o.phone || "+" + s.whatsapp_number, agent_email: o.email || s.support_email, company: s.company, register_url: s.register_url, login_url: s.login_url, whatsapp_number: "+" + s.whatsapp_number, unsubscribe_url: opts.unsubscribeUrl ? opts.unsubscribeUrl(l) : (s.site_url || "") + "/unsubscribe",
        demo_login: demo.login || "", demo_server: demo.server || portalCfg().default_server || "", download_url: links.windows || "", login: accs[0] ? accs[0].login : "", server: accs[0] ? accs[0].server : "", account_type: accs[0] ? accs[0].type_name : "", account: accs[0] ? accs[0].login : "",
        amount: "", method: "", reason: "", retry_url: (s.login_url || "") + "#deposit", verify_url: "", reset_url: "", bonus_expiry_date: bonus ? String(bonus.expires_at).slice(0, 10) : "", two_factor_status: "" }, fromEvent);
    }
    const render = (txt, v) => String(txt || "").replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (v[k] != null ? String(v[k]) : ""));
    // A template send exactly as approved in Meta: header, body values and dynamic URL buttons
    function waTemplateOf(t, v) {
      const varsIn = s => (String(s || "").match(/\{\{\s*[a-z_]+\s*\}\}/g) || []).map(x => { const k = x.replace(/[{}\s]/g, ""); return v[k] != null ? String(v[k]) : ""; });
      const type = ["text", "image"].includes(t.wa_header_type) ? t.wa_header_type : "none";
      return { name: t.wa_template_name || "", language: t.wa_language || "en", params: arr(t.wa_params).map(k => v[k] != null ? String(v[k]) : ""),
        header: type === "image" ? { type, image_url: t.wa_header_image_url || "" } : type === "text" ? { type, text: render(t.wa_header_text, v), params: varsIn(t.wa_header_text) } : { type },
        buttons: arr(t.wa_buttons).map(b => ({ type: b.type, text: b.text, url: b.url || "", param: b.type === "url" ? varsIn(b.url)[0] || "" : "" })) };
    }
    function queueMessage(l, by, t, extra = {}) {
      const v = vars(l, extra.ev), ch = t ? t.channel : extra.channel;
      const category = extra.broadcast_id ? "marketing" : t ? t.category || "transactional" : "transactional", transactional = !!extra.transactional || (!!t && category === "transactional");
      const m = {
        id: newId("M"), lead_id: l.id, channel: ch, direction: "out", template_id: t ? t.id : null, rule_id: extra.rule_id || null, user_id: by.id,
        to: ch === "email" ? l.email : "+" + digits(l.dial_code + l.phone), subject: t ? render(t.subject, v) : clean(extra.subject, 200), body: t ? render(t.body, v) : clean(extra.text, 4000),
        wa_template: t && ch === "whatsapp" ? waTemplateOf(t, v) : null, category, preheader: t && ch === "email" ? render(t.preheader, v) : "", unsubscribe_url: category === "marketing" && ch === "email" ? v.unsubscribe_url : "",
        status: "queued", error: "", provider_id: "", created_at: nowIso(), sent_at: null, broadcast_id: extra.broadcast_id || null,
      };
      if (extra.pw_account) m.pw_account = extra.pw_account;
      // WhatsApp/SMS: clean the number with the client's country (missing country code, leading 0, code typed twice)
      if (ch !== "email") { const pn = require("./phone.js").normalizePhone({ dial: l.dial_code, phone: l.phone, country: l.country }); if (pn) Object.assign(m, { to: pn.e164, dial_code: pn.countryCode, phone: pn.phoneNumber }, pn.guessed ? { phone_guessed: true } : {}); }
      // Marketing emails get their unsubscribe link from the layout's footer (lib/email-layout.js)
      const unsub = (l.unsubscribed || {})[ch];
      if (l.dnc && !(transactional && ch === "email")) { m.status = "blocked"; m.error = "Lead is marked Do not contact"; }
      else if (transactional && ch === "email" && EMAIL_RE.test(l.email || "")) { /* account notices always go */ }
      else if (unsub && !extra.manual) { m.status = "blocked"; m.error = "Client unsubscribed from " + (ch === "email" ? "email" : "WhatsApp") + " messages"; }
      else if (ch === "email" && !EMAIL_RE.test(l.email || "")) { m.status = "blocked"; m.error = "Lead has no valid email"; }
      else if (ch === "whatsapp" && t && !t.wa_template_name && t.wa_meta_required) { m.status = "blocked"; m.error = "WhatsApp template not approved yet"; }
      else if (ch === "whatsapp" && t && !t.wa_template_name && !(l.last_inbound_at && nowMs() - Date.parse(l.last_inbound_at) < 24 * 3600e3)) { m.status = "blocked"; m.error = "WhatsApp needs an approved template outside the 24-hour reply window"; }
      store.put("messages", m);
      activity(l, by, "message", { message_id: m.id, channel: ch, subject: m.subject, preview: m.body.slice(0, 160), status: m.status, rule_id: m.rule_id, template: t ? t.name : "", transactional: !!extra.transactional, broadcast: !!extra.broadcast_id });
      if (m.status === "queued") { if (m.rule_id && m.category !== "transactional" && CAP.day === localDay(m.created_at) && CAP[ch] !== undefined) CAP[ch]++; onQueue(clone(m)); }
      return m;
    }
    function sendMessage(u, leadId, p) {
      const l = leadFor(u, leadId, true);
      if (!["email", "whatsapp"].includes(p.channel)) throw new CrmError("Choose email or WhatsApp.");
      let t = null;
      if (p.template_id) { t = store.get("templates", p.template_id); if (!t || t.channel !== p.channel) throw new CrmError("Template not found."); }
      else {
        if (!clean(p.text)) throw new CrmError("Write a message or choose a template.");
        if (p.channel === "whatsapp" && !(l.last_inbound_at && nowMs() - Date.parse(l.last_inbound_at) < 24 * 3600e3)) throw new CrmError("Free-text WhatsApp is only allowed within 24 hours of the client's last message. Use an approved template.");
      }
      const m = queueMessage(l, u, t, { channel: p.channel, subject: p.subject, text: p.text, manual: true });
      saveLead(l); return m;
    }
    function markMessage(id, status, extra = {}) {
      const m = store.get("messages", id) || store.all("messages").find(x => x.provider_id && x.provider_id === extra.provider_id);
      if (!m) return null;
      const order = ["queued", "sent", "simulated", "delivered", "read"];
      if (status !== "failed" && order.indexOf(status) >= 0 && order.indexOf(m.status) > order.indexOf(status)) return m;
      if (status === "failed" && m.status !== "failed") channelAlert(m.channel, extra.error || m.error, m.id);
      else if (status === "delivered" || status === "read") channelOk(m.channel);
      m.status = status; if (extra.provider_id) m.provider_id = extra.provider_id; if (extra.error) m.error = clean(extra.error, 300);
      if (["sent", "simulated"].includes(status)) m.sent_at = nowIso();
      store.put("messages", m);
      const a = store.all("activities").find(x => x.type === "message" && x.data.message_id === m.id); if (a) { a.data.status = status; store.put("activities", a); }
      return m;
    }
    /* ---------- delivery health: WhatsApp (Interakt / Meta) and email providers can accept a message and reject it later.
       Failures reported by the provider (send error or delivery webhook) raise one alert for admin + operations:
       bell notification, a red banner in the back office and an email to admins. Recipient problems (not on WhatsApp,
       mailbox doesn't exist) alert only when 5+ happen within an hour. A delivered message clears the channel's alerts. ---------- */
    const HEALTH_ID = "channel_health", CH_NAME = { whatsapp: "WhatsApp", email: "Email", sms: "SMS" };
    const RECIPIENT_ERR = /\b(131026|131047|131049|131050|131021|130472)\b|not a whatsapp user|undeliverable to|invalid (phone )?number|mailbox (does not exist|unavailable|full)|user unknown|no such user|recipient address rejected|does not exist|hard bounce|suppressed/i;
    let alertOutbox = [];
    const healthRec = () => store.get("mt5_state", HEALTH_ID) || { id: HEALTH_ID, alerts: {}, recent: [], last_ok: {} };
    function channelAlert(channel, error, messageId) {
      channel = channel || "whatsapp";
      const h = healthRec(), now = nowMs(), txt = clean(String(error || "Rejected by the provider"), 300);
      const recipient = RECIPIENT_ERR.test(txt), code = (txt.match(/\b1[0-9]{5}\b/) || [])[0] || txt.toLowerCase().replace(/[^a-z ]/g, "").trim().slice(0, 50) || "error";
      h.recent = (h.recent || []).filter(r => now - r.at < 3600e3).concat([{ at: now, channel, recipient }]).slice(-200);
      const nRecipient = h.recent.filter(r => r.channel === channel && r.recipient).length;
      if (recipient && nRecipient < 5) { store.put("mt5_state", h); return null; }
      const key = channel + ":" + (recipient ? "recipients" : code), prev = (h.alerts || {})[key] || {};
      const a = Object.assign({ key, channel, code, first_at: nowIso(), count: 0 }, prev.active ? prev : {});
      const due = !prev.active || now - Date.parse(a.notified_at || 0) > 6 * 3600e3;
      Object.assign(a, { active: true, count: (a.count || 0) + 1, last_at: nowIso(), message_id: messageId || a.message_id || null,
        error: recipient ? `${nRecipient} messages in the last hour couldn't be delivered to the recipient (latest: ${txt})` : txt });
      a.text = `${CH_NAME[channel] || channel} messages are being rejected by the provider: ${a.error}`.slice(0, 400);
      if (due) { a.notified_at = nowIso(); opsUsers().forEach(x => notify(x.id, "⚠ " + a.text, null, "alert")); alertOutbox.push(Object.assign({}, a)); }
      h.alerts = Object.assign(h.alerts || {}, { [key]: a }); store.put("mt5_state", h);
      return a;
    }
    function channelOk(channel) {
      const h = healthRec(), act = Object.values(h.alerts || {}).filter(a => a.active && a.channel === channel), last = Date.parse((h.last_ok || {})[channel] || 0);
      if (!act.length && nowMs() - last < 300e3) return;
      act.forEach(a => { a.active = false; a.resolved_at = nowIso(); a.resolved_by = "delivered"; });
      h.last_ok = Object.assign(h.last_ok || {}, { [channel]: nowIso() }); store.put("mt5_state", h);
    }
    // a status report from a provider webhook; messages not in our log (tests, one-time codes) still raise alerts
    function providerStatus(e) {
      if (!e || !["failed", "delivered", "read"].includes(e.status)) return null;
      const m = (e.id && store.get("messages", e.id)) || (e.provider_id && store.all("messages").find(x => x.provider_id === e.provider_id));
      if (m) return markMessage(m.id, e.status, { error: e.error });
      if (e.status === "failed") channelAlert(e.channel, e.error, null); else channelOk(e.channel);
      return null;
    }
    const channelAlerts = u => isOps(u) ? Object.values(healthRec().alerts || {}).filter(a => a.active).sort((a, b) => b.last_at.localeCompare(a.last_at)).map(a => ({ key: a.key, channel: a.channel, text: a.text, count: a.count, first_at: a.first_at, last_at: a.last_at })) : [];
    function resolveChannelAlert(u, key) {
      need(u, isOps, "Only admins or operations can do this.");
      const h = healthRec(), a = (h.alerts || {})[clean(key, 120)]; if (!a) throw new CrmError("Alert not found.", 404);
      a.active = false; a.resolved_at = nowIso(); a.resolved_by = u.id; store.put("mt5_state", h);
      return channelAlerts(u);
    }
    const takeChannelAlerts = () => { const x = alertOutbox; alertOutbox = []; return x; };
    /* ---------- Risk Academy in the back office: who watched which training video, and quiz scores ---------- */
    const academyStaff = u => !!u && u.id && u.id !== "system";
    function academyMine(u) { if (!academyStaff(u)) return {}; const o = {}; store.all("academy_views").filter(v => v.user_id === u.id).forEach(v => { o[v.no] = { pos: v.pos || 0, dur: v.dur || 0, done: !!v.done, quiz: v.quiz || null, updated_at: v.updated_at }; }); return o; }
    function academySave(u, no, d = {}) {
      need(u, academyStaff); no = String(clean(no, 6)); if (!/^\d{1,3}$/.test(no)) throw new CrmError("Unknown episode.", 422);
      const id = u.id + ":" + no, v = store.get("academy_views", id) || { id, user_id: u.id, no, pos: 0, dur: 0, done: false, views: 0, first_at: nowIso() };
      const dur = Number(d.dur) > 0 && Number(d.dur) < 36000 ? Number(d.dur) : v.dur, pos = Math.min(dur || 36000, Math.max(v.pos || 0, Number(d.pos) || 0));
      if (d.start) v.views = (v.views || 0) + 1;
      Object.assign(v, { dur: Math.round(dur || 0), pos: Math.round(pos), updated_at: nowIso() });
      if (!v.done && (d.ended || (v.dur && v.pos / v.dur >= 0.9))) { v.done = true; v.done_at = nowIso(); }
      if (d.quiz && Number.isFinite(Number(d.quiz.score)) && Number(d.quiz.total) > 0) v.quiz = { score: Math.max(0, Math.min(Number(d.quiz.total), Math.round(Number(d.quiz.score)))), total: Math.round(Number(d.quiz.total)), at: nowIso(), best: Math.max(Number((v.quiz || {}).best) || 0, Math.round(Number(d.quiz.score))) };
      store.put("academy_views", v); return academyMine(u)[no];
    }
    function academyTeam(u, total) {
      need(u, x => isOps(x) || isMgr(x), "Only managers and operations leads can see the team's training.");
      const views = store.all("academy_views");
      return store.all("users").filter(x => x.active !== false && !x.sample).map(x => { const mine = views.filter(v => v.user_id === x.id), q = mine.filter(v => v.quiz);
        return { id: x.id, name: x.name, role: x.role, watched: mine.filter(v => v.done).length, started: mine.length, total: Number(total) || 0,
          quiz: q.length ? Math.round(100 * q.reduce((a, v) => a + v.quiz.best / v.quiz.total, 0) / q.length) : null, last_at: mine.map(v => v.updated_at).sort().pop() || null }; })
        .sort((a, b) => b.watched - a.watched || String(a.name).localeCompare(String(b.name)));
    }

    function recordInbound(p) {
      const key = digits(p.phone).slice(-9);
      let l = store.all("leads").filter(x => x.phone_key === key).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (!l) l = createLead(SYSTEM, { first_name: p.name || "WhatsApp", last_name: "contact", phone: digits(p.phone), dial_code: "+", country: p.country || "Unknown", form: "whatsapp", utm: { utm_source: "whatsapp" } }, { requireEmail: false, source: "whatsapp" });
      const m = { id: newId("M"), lead_id: l.id, channel: p.channel || "whatsapp", direction: "in", to: "", subject: "", body: clean(p.text, 4000), status: "received", provider_id: clean(p.provider_id, 120), created_at: nowIso(), user_id: "system" };
      store.put("messages", m);
      l.last_inbound_at = m.created_at;
      activity(l, SYSTEM, "message", { message_id: m.id, channel: m.channel, direction: "in", preview: m.body.slice(0, 160), status: "received" });
      if (/^\s*(stop|unsubscribe|stop all|توقف|بند)\s*[.!]*\s*$/i.test(m.body)) {
        l.unsubscribed = Object.assign({}, l.unsubscribed, { [m.channel]: true });
        activity(l, SYSTEM, "edit", { fields: ["unsubscribed." + m.channel], changes: [{ field: "unsubscribed." + m.channel, from: "false", to: "true (client replied STOP)" }] });
      }
      // a real reply (not STOP / "not interested" again) brings a Not interested lead back to its agent
      if (l.ni && !/\b(stop|unsubscribe|not\s*interested|no\s*thanks?|don'?t\s*(call|message|contact))\b/i.test(m.body)) comeBack(l, `Wrote on ${m.channel === "email" ? "email" : "WhatsApp"}: "${m.body.slice(0, 60)}"`);
      notify(l.owner_id, `💬 ${l.first_name} ${l.last_name} replied on WhatsApp: "${m.body.slice(0, 60)}"`, l.id, "reply");
      saveLead(l); fire("whatsapp_reply", l);
      return { lead_id: l.id, message_id: m.id };
    }
    function listMessages(u, f = {}) {
      need(u, u2 => canComm(u2) || isMkt(u2));
      if (f.broadcast_id) return store.all("messages").filter(m => m.broadcast_id === f.broadcast_id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300).map(m => Object.assign({}, m, { lead: brief(store.get("leads", m.lead_id)) }));
      let rows = store.all("messages");
      if (f.channel) rows = rows.filter(m => m.channel === f.channel);
      if (f.status) rows = rows.filter(m => m.status === f.status);
      if (f.direction) rows = rows.filter(m => m.direction === f.direction);
      rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return rows.slice(0, 300).map(m => Object.assign({}, m, { lead: brief(store.get("leads", m.lead_id)), rule_name: m.rule_id ? (store.get("automations", m.rule_id) || {}).name || "" : "" }));
    }

    /* ---------- automation engine ---------- */
    function conditionsOk(c, l) {
      c = c || {};
      const chk = (list, val) => !arr(list).length || arr(list).map(lc).includes(lc(val));
      return chk(c.stages, l.stage) && chk(c.countries, l.country) && chk(c.interests, l.interest) && chk(c.sources, l.utm_source || "direct") && chk(c.temperatures, l.temperature) && (!c.no_owner_only || !l.owner_id);
    }
    function triggerOk(r, l, ev) {
      const t = r.trigger || {};
      if (t.type === "stage_changed") return !arr(t.stages).length || arr(t.stages).includes(ev ? ev.to : l.stage);
      if (t.type === "call_logged") return !arr(t.outcomes).length || arr(t.outcomes).includes(ev ? ev.outcome : l.last_outcome);
      if (t.type === "no_contact") return OPEN.has(l.stage) && !l.connected_calls && nowMs() - Date.parse(l.created_at) >= (Number(t.hours) || 24) * 3600e3;
      if (t.type === "inactive") return OPEN.has(l.stage) && nowMs() - Date.parse(l.last_activity_at || l.created_at) >= (Number(t.days) || 7) * 864e5;
      if (t.type === "stage_stuck") return OPEN.has(l.stage) && !l.deposit_pending && (!arr(t.stages).length || arr(t.stages).includes(l.stage)) && nowMs() - Date.parse(stageSince(l)) >= (Number(t.days) || 2) * 864e5;
      if (t.type === "demo_idle") return OPEN.has(l.stage) && !!(l.demo && l.demo.given_at && !l.demo.first_trade_at) && nowMs() - Date.parse(l.demo.given_at) >= (Number(t.days) || 2) * 864e5;
      if (t.type === "registration_incomplete") { const x = l.client_id && store.get("clients", l.client_id); return !!x && lifecycleOf(l) === "registered" && nowMs() - Date.parse(x.created_at) >= (Number(t.hours) || 24) * 3600e3; }
      if (t.type === "funded_not_trading") { if (lifecycleOf(l) !== "funded") return false; const f = clientFacts(l), first = f.deps.map(p => p.completed_at).sort()[0] || l.funded_at; return !!first && nowMs() - Date.parse(first) >= (Number(t.days) || 3) * 864e5; }
      if (t.type === "client_dormant") return lifecycleOf(l) === "dormant";
      if (t.type === "bonus_expiring") return OPEN.has(l.stage) && store.all("bonuses").some(b => b.lead_id === l.id && ["credited", "traded"].includes(b.status) && Date.parse(b.expires_at) - nowMs() <= (Number(t.days) || 5) * 864e5);
      return true;
    }
    function inQuiet(ms) {
      const q = settings().quiet; if (!q || !q.enabled) return 0;
      const toMin = s => { const [h, m] = String(s).split(":").map(Number); return (h || 0) * 60 + (m || 0); };
      const d = new Date(ms + tz() * 60000), cur = d.getUTCHours() * 60 + d.getUTCMinutes(), st = toMin(q.start), en = toMin(q.end);
      const quiet = st > en ? cur >= st || cur < en : cur >= st && cur < en;
      if (!quiet) return 0;
      let wait = en - cur; if (wait < 0) wait += 1440; return wait * 60000;
    }
    function schedule(r, l, ev) {
      if (r.once_per_lead !== false && (BATCH ? BATCH.jobs.has(r.id + "|" + l.id) : store.all("jobs").some(j => j.rule_id === r.id && j.lead_id === l.id))) return null;
      if (ev && ev.once_key && store.all("jobs").some(j => j.rule_id === r.id && j.lead_id === l.id && j.ev && j.ev.once_key === ev.once_key)) return null;
      let run = nowMs() + (Number(r.delay_minutes) || 0) * 60000;
      if (!NOW_TRIGGERS.has(r.trigger.type) && arr(r.actions).some(a => a.type === "send_email" || a.type === "send_whatsapp")) run += inQuiet(run);
      const j = { id: newId("J"), rule_id: r.id, lead_id: l.id, event: r.trigger.type, ev: ev || null, run_at: new Date(run).toISOString(), status: "pending", result: "", created_at: nowIso(), done_at: null };
      store.put("jobs", j); if (BATCH) BATCH.jobs.add(r.id + "|" + l.id); return j;
    }
    function fire(type, l, ev) {
      for (const r of store.all("automations")) {
        if (r.active === false || !r.trigger || r.trigger.type !== type) continue;
        if (!triggerOk(r, l, ev) || !conditionsOk(r.conditions, l)) continue;
        schedule(r, l, ev);
      }
    }
    // Automatic marketing messages sent today, per channel (counted once per day, then kept up to date as messages are queued)
    let CAP = { day: "", email: 0, whatsapp: 0 };
    const autoCapOf = ch => { const c = settings().auto_cap || {}; return Math.max(0, Number(c[ch]) || 0); };
    function autoCount(ch) {
      const day = localDay(nowIso());
      if (CAP.day !== day) {
        CAP = { day, email: 0, whatsapp: 0 };
        store.all("messages").forEach(m => { if (m.rule_id && m.direction === "out" && m.category !== "transactional" && m.status !== "blocked" && localDay(m.created_at) === day && CAP[m.channel] !== undefined) CAP[m.channel]++; });
      }
      return CAP[ch] || 0;
    }
    const autoCapFull = ch => { const cap = autoCapOf(ch); return cap > 0 && autoCount(ch) >= cap; };
    const nextLocalDay = () => { const d = Math.floor((nowMs() + tz() * 60000) / 864e5) + 1; return d * 864e5 - tz() * 60000; };
    const importWelcome = (l, r) => !!l && !!r && l.source_type === "import" && ["lead_created", "lead_assigned"].includes((r.trigger || {}).type);
    // A message already queued by the welcome / intro automation for an imported lead is not sent (checked just before sending)
    function skipQueuedImportWelcome(id) {
      const m = store.get("messages", id); if (!m || m.status !== "queued" || !m.rule_id) return false;
      if (!importWelcome(store.get("leads", m.lead_id), store.get("automations", m.rule_id))) return false;
      markMessage(m.id, "skipped", { error: "Imported lead: no automatic welcome messages" }); return true;
    }
    function runJob(j) {
      const r = store.get("automations", j.rule_id), l = store.get("leads", j.lead_id);
      const done = (status, result) => { j.status = status; j.result = result; j.done_at = nowIso(); store.put("jobs", j); };
      if (!r || !l) return done("cancelled", "Rule or lead no longer exists");
      if (r.active === false) return done("cancelled", "Rule switched off");
      if (!conditionsOk(r.conditions, l)) return done("skipped", "Conditions no longer match");
      if (TIME_TRIGGERS.has(r.trigger.type) && !triggerOk(r, l)) return done("skipped", "Trigger no longer true");
      if (r.trigger.type === "card_payment_failed") { // the client may have paid in the meantime
        const p = j.ev && store.get("payments", j.ev.payment_id), paidSince = p && store.all("payments").some(q => q.client_id === p.client_id && q.type === "deposit" && q.created_at > p.created_at && ["paid", "approved", "first_approved", "completed"].includes(q.status));
        if (!p || p.status !== "cancelled" || paidSince) return done("skipped", "The client has paid or tried again");
      }
      // Daily limit for automatic marketing messages: over the limit, the whole job waits for the next day (nothing is lost)
      // Imported leads never get the welcome / intro messages, including jobs scheduled before this rule existed
      const quiet = !!(j.ev && j.ev.no_messages) || importWelcome(l, r);
      if (!quiet) {
        const full = arr(r.actions).filter(a => a.type === "send_email" || a.type === "send_whatsapp").map(a => store.get("templates", a.template_id)).find(t => t && (t.category || "transactional") !== "transactional" && autoCapFull(t.channel));
        if (full) {
          const run = nextLocalDay(); j.run_at = new Date(run + inQuiet(run)).toISOString(); j.waited = (j.waited || 0) + 1;
          j.result = `Waiting for tomorrow: today's limit of ${autoCapOf(full.channel)} automatic ${full.channel === "email" ? "emails" : "WhatsApp messages"} is reached`; store.put("jobs", j); return;
        }
      }
      const out = [];
      for (const a of arr(r.actions)) {
        try {
          if (a.type === "send_email" || a.type === "send_whatsapp") {
            const t = store.get("templates", a.template_id);
            if (!t) { out.push("template missing"); continue; }
            if (quiet) { out.push(`${t.channel} not sent: imported lead`); continue; }
            // Skip when this client just got a message that says the same thing (a demo opened in the client area, a deposit email on the day of the first deposit)
            const sentAround = arr(a.skip_if_sent).length && store.all("messages").some(z => z.lead_id === l.id && arr(a.skip_if_sent).includes(z.template_id) && z.status !== "blocked" && Math.abs(Date.parse(z.created_at) - Date.parse(j.created_at)) <= (Number(a.skip_within_minutes) || 10) * 60000);
            if (sentAround) { out.push(`${t.channel} skipped: already sent`); continue; }
            const m = queueMessage(l, { id: "system", name: "Automation" }, t, { rule_id: r.id, ev: j.ev }); out.push(`${t.channel} ${m.status}${m.error === "WhatsApp template not approved yet" ? ": " + m.error : ""}`);
            const fb = m.error === "WhatsApp template not approved yet" && a.fallback_email_id && store.get("templates", a.fallback_email_id);
            if (fb) { const m2 = queueMessage(l, { id: "system", name: "Automation" }, fb, { rule_id: r.id, ev: j.ev }); out.push(`email ${m2.status} instead`); }
          } else if (a.type === "create_task") {
            if (!l.owner_id) { out.push("task skipped: unassigned"); continue; }
            createTaskFor(l, SYSTEM, { type: a.task_type || "call", title: a.title || r.name, due_at: new Date(nowMs() + (Number(a.due_in_hours) || 0) * 3600e3).toISOString(), auto: true }); out.push("task created");
          } else if (a.type === "notify_owner") {
            notify(l.owner_id, render(a.text || r.name, vars(l)), l.id, "auto"); out.push("owner notified");
          } else if (a.type === "notify_managers") {
            store.all("users").filter(x => x.active !== false && (x.role === "manager" || x.role === "admin")).forEach(x => notify(x.id, render(a.text || r.name, vars(l)) + ` (${l.reference})`, l.id, "auto")); out.push("managers notified");
          } else if (a.type === "change_stage") {
            if (a.stage && a.stage !== l.stage) { const from = setStage(l, { id: "system" }, a.stage, { lost_reason: a.lost_reason || "Unreachable after attempts" }); out.push("stage → " + a.stage); if (from !== false) { saveLead(l); fire("stage_changed", l, { from, to: a.stage }); } }
          } else if (a.type === "reassign") {
            const p = pickOwner(l); if (p.owner && p.owner.id !== l.owner_id) { setOwner(l, p.owner, SYSTEM, "Automation: " + r.name); out.push("reassigned"); }
          }
        } catch (e) { out.push("error: " + e.message); }
      }
      activity(l, SYSTEM, "automation", { rule_id: r.id, rule: r.name, result: out.join(", ") });
      saveLead(l); done("done", out.join(", "));
    }
    function tick() { return withFacts(tick0); }
    function tick0() {
      // 1) time-based triggers
      const timed = store.all("automations").filter(r => r.active !== false && r.trigger && TIME_TRIGGERS.has(r.trigger.type));
      if (timed.length) {
        const leads = store.all("leads").filter(l => OPEN.has(l.stage) || l.stage === "funded" || l.client_id);
        for (const r of timed) for (const l of leads) if (triggerOk(r, l) && conditionsOk(r.conditions, l)) schedule(r, l);
      }
      // 2) due jobs
      const now = nowIso(); let ran = 0;
      store.all("jobs").filter(j => j.status === "pending" && j.run_at <= now).sort((a, b) => a.run_at.localeCompare(b.run_at)).slice(0, 200).forEach(j => { runJob(j); ran++; });
      // 3) lead hygiene (SLA reassignment, recycling) and 4) broadcasts
      const hy = hygieneTick(), bc = runBroadcasts(), bx = journeyTick(); gatewayTick(); ibTick(); chatTick(); if (ibCfg().run_mode === "live") ibCheckCpa();
      return { ran, reassigned: hy.reassigned, recycled: hy.recycled, broadcast_sent: bc.sent, bonus_expired: bx };
    }

    /* ---------- config CRUD ---------- */
    function crud(col, perm, prep) {
      return {
        list: u => { need(u, col === "rules" ? isMgr : x => canComm(x) || isMkt(x)); return store.all(col).sort((a, b) => (a.priority || 0) - (b.priority || 0) || String(a.name).localeCompare(String(b.name))); },
        save: (u, obj) => { need(u, perm); const cur = obj.id ? store.get(col, obj.id) : null; const o = prep(Object.assign({}, cur || {}, obj), cur); o.id = cur ? cur.id : newId(col[0].toUpperCase()); o.updated_at = nowIso(); if (!cur) o.created_at = o.updated_at; return store.put(col, o); },
        remove: (u, id) => { need(u, perm); const cur = store.get(col, id); if (cur && cur.system) throw new CrmError("This is a system email. You can edit it, but it can't be deleted."); store.remove(col, id); return { ok: true }; },
      };
    }
    const listOf = v => arr(v).map(x => clean(x, 80)).filter(Boolean);
    const rulesCrud = crud("rules", isMgr, o => {
      if (!clean(o.name)) throw new CrmError("Name the territory.", 422, { name: "Required" });
      o.name = clean(o.name, 80); o.active = o.active !== false; o.priority = Number(o.priority) || 0; o.method = o.method === "least_loaded" ? "least_loaded" : "round_robin";
      o.match = { countries: listOf(o.match && o.match.countries), cities: listOf(o.match && o.match.cities), areas: listOf(o.match && o.match.areas), sources: listOf(o.match && o.match.sources).map(s => s.toLowerCase()), interests: listOf(o.match && o.match.interests), languages: listOf(o.match && o.match.languages) };
      o.agents = arr(o.agents).filter(id => store.get("users", id)); o.cursor = o.cursor || 0; return o;
    });
    const tplCrud = crud("templates", canComm, o => {
      if (!clean(o.name)) throw new CrmError("Name the template.", 422, { name: "Required" });
      if (!["email", "whatsapp"].includes(o.channel)) throw new CrmError("Choose a channel.");
      o.name = clean(o.name, 80); o.subject = clean(o.subject, 200);
      // keep the line breaks: paragraphs, points, buttons and the terms box all depend on them
      o.body = String(o.body == null ? "" : o.body).replace(/\r\n?/g, "\n").replace(/[\u2028\u2029]/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim().slice(0, 6000);
      if (!o.body) throw new CrmError("Write the message text.", 422, { body: "Required" });
      o.wa_template_name = clean(o.wa_template_name, 120).toLowerCase().replace(/[^a-z0-9_]/g, "_"); o.wa_language = clean(o.wa_language, 12) || "en";
      o.wa_params = arr(o.wa_params).filter(k => TEMPLATE_VARS.includes(k));
      o.preheader = clean(o.preheader, 150); o.category = ["transactional", "marketing"].includes(o.category) ? o.category : "marketing";
      o.wa_header_type = ["text", "image"].includes(o.wa_header_type) ? o.wa_header_type : "none"; o.wa_header_text = clean(o.wa_header_text, 60); o.wa_footer_text = clean(o.wa_footer_text, 60);
      o.wa_header_image_url = /^https:\/\/[^\s]+\.(png|jpe?g)(\?[^\s]*)?$/i.test(o.wa_header_image_url || "") ? clean(o.wa_header_image_url, 400) : "";
      if (o.wa_header_type === "image" && !o.wa_header_image_url) throw new CrmError("The header image must be a hosted https JPG or PNG.", 422, { wa_header_image_url: "JPG or PNG" });
      o.wa_buttons = arr(o.wa_buttons).filter(b => b && clean(b.text)).slice(0, 2).map(b => ({ type: b.type === "url" ? "url" : "quick_reply", text: clean(b.text, 25), url: b.type === "url" ? clean(b.url, 300) : "" }));
      if (o.system) o.active = true; // system emails can be edited but not switched off
      return o;
    });
    const autoCrud = crud("automations", canComm, (o, cur) => {
      if (!clean(o.name)) throw new CrmError("Name the automation.", 422, { name: "Required" });
      if (!o.trigger || !TRIGGERS.includes(o.trigger.type)) throw new CrmError("Choose a trigger.");
      o.name = clean(o.name, 100); o.active = o.active !== false; o.delay_minutes = Math.max(0, Number(o.delay_minutes) || 0); o.once_per_lead = o.once_per_lead !== false;
      o.trigger = { type: o.trigger.type, stages: listOf(o.trigger.stages), outcomes: listOf(o.trigger.outcomes), hours: Number(o.trigger.hours) || 24, days: Number(o.trigger.days) || ({ stage_stuck: 2, demo_idle: 2, bonus_expiring: 5, funded_not_trading: 3, client_dormant: 30 }[o.trigger.type] || 7) };
      o.conditions = { stages: listOf(o.conditions && o.conditions.stages), countries: listOf(o.conditions && o.conditions.countries), interests: listOf(o.conditions && o.conditions.interests), sources: listOf(o.conditions && o.conditions.sources), temperatures: listOf(o.conditions && o.conditions.temperatures) };
      const before = arr(cur && cur.actions); // the editor doesn't show these two rules, so an edit keeps them
      o.actions = arr(o.actions).filter(a => a && a.type).map(a => { const was = before.find(b => b.type === a.type && b.template_id === a.template_id) || {}, skip = a.skip_if_sent || was.skip_if_sent, fb = a.fallback_email_id || was.fallback_email_id;
        return Object.assign({ type: a.type, template_id: a.template_id || "", task_type: a.task_type || "call", title: clean(a.title, 120), due_in_hours: Number(a.due_in_hours) || 0, text: clean(a.text, 300), stage: a.stage || "", lost_reason: clean(a.lost_reason, 80) }, skip ? { skip_if_sent: arr(skip), skip_within_minutes: Number(a.skip_within_minutes || was.skip_within_minutes) || 10 } : {}, fb ? { fallback_email_id: fb } : {}); });
      if (!o.actions.length) throw new CrmError("Add at least one action.");
      return o;
    });

    /* ---------- users & security ---------- */
    const LOCK_AFTER = 5, LOCK_MIN = 15;
    const isLocked = x => x && x.locked_until && Date.parse(x.locked_until) > nowMs();
    const needs2fa = x => { const req = arr(settings().require_2fa_roles); return !!x && req.includes(x.role) && !x.totp_enabled; };
    const publicUser = x => ({ id: x.id, name: x.name, email: x.email, username: x.username, phone: x.phone, role: x.role, active: x.active !== false, accepts_leads: x.accepts_leads !== false, languages: x.languages || [], team: x.team || "", target_ftd: x.target_ftd || 0, target_amount: x.target_amount || 0, extension: x.extension || "", created_at: x.created_at, last_login_at: x.last_login_at || null, sample: !!x.sample,
      has_password: !!x.password_hash, must_change_password: !!x.must_change_password, totp_enabled: !!x.totp_enabled, needs_2fa_setup: needs2fa(x), locked: !!isLocked(x), locked_until: isLocked(x) ? x.locked_until : null, failed_logins: x.failed_logins || 0, password_changed_at: x.password_changed_at || null, session_ver: x.session_ver || 0 });
    function checkPassword(pw, username) {
      pw = String(pw || "");
      if (pw.length < 10) throw new CrmError("Use at least 10 characters for the password.", 422, { password: "At least 10 characters" });
      if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw new CrmError("Use letters and numbers in the password.", 422, { password: "Letters and numbers" });
      if (username && pw.toLowerCase().includes(String(username).toLowerCase())) throw new CrmError("The password can't contain your username or the name part of your email.", 422, { password: "Contains your name" });
      if (/^(password|absel|qwerty|12345)/i.test(pw)) throw new CrmError("Choose a less common password.", 422, { password: "Too common" });
      return true;
    }
    function listUsers(u) {
      need(u, x => isMgr(x) || isMktMgr(x));
      return store.all("users").map(x => Object.assign(publicUser(x), { open_leads: openLeadsOf(x.id), territories: store.all("rules").filter(r => arr(r.agents).includes(x.id)).map(r => r.name) })).sort((a, b) => a.name.localeCompare(b.name));
    }
    // o.passwordHash: a hash the adapter computed (the browser prototype hashes asynchronously)
    function saveUser(u, p, o2 = {}) {
      need(u, isAdmin, "Only admins can manage users.");
      const cur = p.id ? store.get("users", p.id) : null;
      const o = Object.assign({}, cur || {});
      o.name = clean(p.name ?? o.name, 80); if (!o.name) throw new CrmError("Enter a name.", 422, { name: "Required" });
      o.email = lc(p.email ?? o.email); o.phone = clean(p.phone ?? o.phone, 30); o.team = clean(p.team ?? o.team, 60);
      o.username = lc(p.username ?? o.username).replace(/[^a-z0-9._-]/g, "");
      if (o.username.length < 3) throw new CrmError("Use at least 3 letters or numbers for the username.", 422, { username: "Too short" });
      if (store.all("users").some(x => x.username === o.username && x.id !== o.id)) throw new CrmError("That username is taken.", 422, { username: "Taken" });
      o.role = ROLES.includes(p.role) ? p.role : o.role || "agent";
      const wasActive = cur ? cur.active !== false : true;
      o.active = p.active !== undefined ? !!p.active : o.active !== false; o.accepts_leads = p.accepts_leads !== undefined ? !!p.accepts_leads : o.accepts_leads !== false;
      o.languages = p.languages !== undefined ? listOf(p.languages) : o.languages || []; o.target_ftd = Number(p.target_ftd ?? o.target_ftd) || 0; o.target_amount = Number(p.target_amount ?? o.target_amount) || 0; o.extension = clean(p.extension ?? o.extension, 20);
      if (cur && cur.id === u.id && (o.role !== "admin" || !o.active)) throw new CrmError("You can't remove your own admin access.");
      if (p.password) {
        checkPassword(p.password, o.username);
        const h = o2.passwordHash || (opts.hashPassword && opts.hashPassword(String(p.password)));
        if (!h) throw new CrmError("Passwords can't be set here.");
        o.password_hash = h; o.password_changed_at = nowIso(); o.session_ver = (o.session_ver || 0) + 1;
        o.must_change_password = u.id === o.id ? false : p.must_change_password !== false;
        o.failed_logins = 0; o.locked_until = null;
      } else if (!cur) throw new CrmError("Set a starting password for the new account.", 422, { password: "Required" });
      if (wasActive && !o.active) o.session_ver = (o.session_ver || 0) + 1; // deactivating signs them out
      o.id = cur ? cur.id : newId("U"); if (!cur) o.created_at = nowIso(); o.updated_at = nowIso();
      store.put("users", o);
      if (cur) logSecurity(u, cur.id === u.id ? "profile_updated" : "user_updated", o); else logSecurity(u, "user_created", o);
      return publicUser(o);
    }
    function logSecurity(by, event, target, meta = {}) {
      store.put("logins", { id: newId("G"), event, user_id: target ? target.id : null, username: target ? target.username : clean(meta.username, 60), by: by ? by.id : null, ip: clean(meta.ip, 64), ua: clean(meta.ua, 200), detail: clean(meta.detail, 200), created_at: nowIso() });
      const all = store.all("logins"); if (all.length > 5000) all.sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, all.length - 5000).forEach(x => store.remove("logins", x.id));
    }
    // Step 1 of sign-in: find the account (the adapter then checks the password hash itself)
    function authLookup(username) {
      const x = store.all("users").find(y => y.username === lc(username));
      if (!x) return { user: null };
      return { user: { id: x.id, username: x.username, password_hash: x.password_hash || "", active: x.active !== false, locked: !!isLocked(x), locked_until: x.locked_until || null, totp_enabled: !!x.totp_enabled, session_ver: x.session_ver || 0 } };
    }
    // Step 2: record the result. outcome: ok | bad_password | bad_code | unknown | locked | inactive
    function authResult(username, outcome, meta = {}) {
      const x = store.all("users").find(y => y.username === lc(username));
      if (!x) { logSecurity(null, "login_unknown_user", null, Object.assign({ username }, meta)); return null; }
      if (outcome === "ok") {
        x.failed_logins = 0; x.locked_until = null; x.last_login_at = nowIso(); store.put("users", x);
        logSecurity(x, "login_ok", x, meta); return publicUser(x);
      }
      if (outcome === "bad_password" || outcome === "bad_code") {
        x.failed_logins = (x.failed_logins || 0) + 1;
        if (x.failed_logins >= LOCK_AFTER) { x.locked_until = new Date(nowMs() + LOCK_MIN * 60000).toISOString(); x.failed_logins = 0; logSecurity(null, "account_locked", x, meta); }
        store.put("users", x);
      }
      logSecurity(null, "login_" + outcome, x, meta);
      return null;
    }
    function changeOwnPassword(u, newPassword, o2 = {}) {
      const x = store.get("users", u.id); if (!x) throw new CrmError("User not found", 404);
      checkPassword(newPassword, x.username);
      const h = o2.passwordHash || (opts.hashPassword && opts.hashPassword(String(newPassword)));
      if (!h) throw new CrmError("Passwords can't be set here.");
      if (opts.verifyPassword && x.password_hash && opts.verifyPassword(String(newPassword), x.password_hash)) throw new CrmError("Choose a password you haven't just used.", 422, { new: "Same as current" });
      x.password_hash = h; x.password_changed_at = nowIso(); x.must_change_password = false; x.session_ver = (x.session_ver || 0) + 1;
      store.put("users", x); logSecurity(x, "password_changed", x);
      return publicUser(x);
    }
    function adminUserAction(u, userId, action) {
      need(u, isAdmin, "Only admins can do this.");
      const x = store.get("users", userId); if (!x) throw new CrmError("User not found", 404);
      if (action === "unlock") { x.locked_until = null; x.failed_logins = 0; }
      else if (action === "signout") x.session_ver = (x.session_ver || 0) + 1;
      else if (action === "reset_2fa") { if (x.id === u.id) throw new CrmError("Turn off your own two-step verification from your account menu."); x.totp_enabled = false; x.totp_secret = null; x.totp_pending = null; x.session_ver = (x.session_ver || 0) + 1; }
      else throw new CrmError("Unknown action");
      store.put("users", x); logSecurity(u, "admin_" + action, x);
      return publicUser(x);
    }
    function totpBegin(u) {
      const x = store.get("users", u.id); if (!x) throw new CrmError("User not found", 404);
      if (!opts.random) throw new CrmError("Not available here.");
      x.totp_pending = base32Encode(opts.random(20)); store.put("users", x);
      const issuer = encodeURIComponent((settings().company || "Absel") + " CRM");
      return { secret: x.totp_pending, otpauth: `otpauth://totp/${issuer}:${encodeURIComponent(x.username)}?secret=${x.totp_pending}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30` };
    }
    function totpEnable(u, code) {
      const x = store.get("users", u.id); if (!x || !x.totp_pending) throw new CrmError("Start the setup again.");
      if (!totpVerify(x.totp_pending, code, nowMs())) throw new CrmError("That code is wrong or expired. Check your phone's clock and try the newest code.", 422, { code: "Wrong code" });
      x.totp_secret = x.totp_pending; x.totp_pending = null; x.totp_enabled = true; store.put("users", x); logSecurity(x, "2fa_enabled", x);
      return publicUser(x);
    }
    function totpDisable(u, code) {
      const x = store.get("users", u.id); if (!x || !x.totp_enabled) throw new CrmError("Two-step verification is not on.");
      if (arr(settings().require_2fa_roles).includes(x.role)) throw new CrmError("Your role requires two-step verification. Ask an admin to change this in Settings.");
      if (!totpVerify(x.totp_secret, code, nowMs())) throw new CrmError("That code is wrong or expired.", 422, { code: "Wrong code" });
      x.totp_enabled = false; x.totp_secret = null; store.put("users", x); logSecurity(x, "2fa_disabled", x);
      return publicUser(x);
    }
    const totpCheck = (userId, code) => { const x = store.get("users", userId); return !!(x && x.totp_enabled && totpVerify(x.totp_secret, code, nowMs())); };
    function listLogins(u, f = {}) {
      need(u, isAdmin, "Only admins can see sign-in activity.");
      let rows = store.all("logins"); if (f.user_id) rows = rows.filter(r => r.user_id === f.user_id);
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300).map(r => Object.assign({}, r, { name: r.user_id ? userName(r.user_id) : "", by_name: r.by && r.by !== r.user_id ? userName(r.by) : "" }));
    }
    // Before a signed-in user can work: forced password change and required 2FA setup
    function gate(u) { const x = store.get("users", u.id); if (!x) return "gone"; if (x.must_change_password) return "change_password"; if (needs2fa(x)) return "setup_2fa"; return null; }
    function setTarget(u, userId, ftd, amount) {
      need(u, isMgr, "Only sales managers set targets.");
      const x = store.get("users", userId); if (!x || !isSalesRole(x.role)) throw new CrmError("Choose a sales team member.");
      x.target_ftd = Math.max(0, Math.round(Number(ftd) || 0)); x.target_amount = Math.max(0, Math.round(Number(amount) || 0)); x.updated_at = nowIso();
      store.put("users", x); return publicUser(x);
    }
    function setAvailability(u, accepts) { const x = store.get("users", u.id); if (!x) throw new CrmError("User not found", 404); x.accepts_leads = !!accepts; store.put("users", x); return publicUser(x); }
    function exportAll(u) {
      need(u, isAdmin, "Only admins can download a full backup.");
      const cols = COLLECTIONS;
      logSecurity(u, "backup_downloaded", u);
      return { format: "absel-crm-backup", version: 1, exported_at: nowIso(), collections: Object.fromEntries(cols.map(c => [c, clone(store.all(c))])) };
    }

    /* ---------- notifications ---------- */
    function listNotifications(u) { return store.all("notifications").filter(n => n.user_id === u.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50); }
    function markRead(u, ids) { store.all("notifications").filter(n => n.user_id === u.id && !n.read && (!ids || arr(ids).includes(n.id))).forEach(n => { n.read = true; store.put("notifications", n); }); return { ok: true }; }

    /* ---------- settings ---------- */
    function getSettings() { return clone(settings()); }
    // What the public website may read (GET /site-config.js). Nothing else from the settings leaves the server.
    function siteConfig() {
      const s = settings(), origin = (() => { try { return new URL(s.site_url).origin; } catch { return ""; } })();
      // Links on the site's own address stay relative, as they were in the page
      const link = u => { const v = String(u || ""); if (!/^https?:\/\/[^\s"'<>]+$/i.test(v)) return ""; try { const x = new URL(v); return x.origin === origin ? x.pathname + x.search + x.hash : v; } catch { return ""; } };
      const out = { registerUrl: link(s.register_url), loginUrl: link(s.login_url), whatsapp: digits(s.whatsapp_number), supportEmail: EMAIL_RE.test(s.support_email || "") ? s.support_email : "" };
      const w = s.website || {}, pub = Object.fromEntries(Object.entries(out).filter(x => x[1]));
      if (w.content && Object.keys(w.content).length) pub.content = w.content;
      if (w.faq && w.faq.length) pub.faq = w.faq;
      if (w.markets && w.markets.length) pub.markets = w.markets;
      ["popup_delay", "exit_intent", "live_ticker"].forEach(k => { if (w[k] !== undefined) pub[k] = w[k]; });
      return pub;
    }
    // Only known fields are kept. An empty field goes back to the page's own text. The page sets all of this as text, never as markup.
    function cleanWebsite(q, old) {
      const text = (v, max) => String(v == null ? "" : v).replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max), w = Object.assign({}, old);
      if (q.content) { w.content = {}; for (const x of SITE_FIELDS.FIELDS) { const v = text(q.content[x.k], x.long ? 3000 : 600); if (!v) continue;
        if (x.href && !/^(https?:\/\/|\/)[^\s"'<>]*$/i.test(v)) throw new CrmError(`"${x.l}" must be a link starting with https:// or /`, 422, { [x.k]: "Link needed" }); w.content[x.k] = v; } }
      if (Array.isArray(q.faq)) w.faq = q.faq.map(i => ({ q: text(i && i.q, 300), a: text(i && i.a, 3000) })).filter(i => i.q && i.a).slice(0, 40);
      if (Array.isArray(q.markets)) w.markets = q.markets.slice(0, 5).map((m, i) => { const d = SITE_FIELDS.MARKETS[i]; return { k: d.k, t: text(m && m.t, 80) || d.t, d: text(m && m.d, 600) || d.d, pts: arr(m && m.pts).map(p => text(p, 200)).filter(Boolean).slice(0, 10), rows: arr(m && m.rows).map(r => [text(r && r[0], 40), text(r && r[1], 120)]).filter(r => r[0]).slice(0, 30) }; });
      if (q.popup_delay !== undefined) w.popup_delay = Math.max(0, Math.min(600, Number(q.popup_delay) || 0));
      if (q.exit_intent !== undefined) w.exit_intent = !!q.exit_intent;
      if (q.live_ticker !== undefined) w.live_ticker = !!q.live_ticker;
      return w;
    }
    function saveSettings(u, p) {
      need(u, isAdmin, "Only admins can change settings.");
      ["register_url", "login_url", "site_url"].forEach(k => { if (p[k] !== undefined && !/^https?:\/\/[^\s"'<>]+$/i.test(clean(p[k], 300))) throw new CrmError("Enter a full link starting with https://", 422, { [k]: "Full link needed" }); });
      if (p.support_email !== undefined && !EMAIL_RE.test(clean(p.support_email, 300))) throw new CrmError("Enter a valid support email address.", 422, { support_email: "Valid email needed" });
      if (p.whatsapp_number !== undefined && !/^\d{8,15}$/.test(digits(p.whatsapp_number))) throw new CrmError("Enter the WhatsApp number with its country code, 8 to 15 digits.", 422, { whatsapp_number: "8 to 15 digits" });
      const s = settings();
      if (p.website) s.website = cleanWebsite(p.website, s.website);
      ["company", "register_url", "login_url", "support_email", "currency"].forEach(k => { if (p[k] !== undefined) s[k] = clean(p[k], 300); });
      if (p.whatsapp_number !== undefined) s.whatsapp_number = digits(p.whatsapp_number);
      ["tz_offset_min", "sla_minutes", "max_attempts"].forEach(k => { if (p[k] !== undefined) s[k] = Number(p[k]) || 0; });
      if (p.retry_hours !== undefined) s.retry_hours = arr(typeof p.retry_hours === "string" ? p.retry_hours.split(",") : p.retry_hours).map(Number).filter(n => n > 0);
      if (p.fallback !== undefined) s.fallback = p.fallback === "round_robin_all" ? "round_robin_all" : "pool";
      if (p.quiet) s.quiet = { enabled: !!p.quiet.enabled, start: /^\d{2}:\d{2}$/.test(p.quiet.start) ? p.quiet.start : "21:00", end: /^\d{2}:\d{2}$/.test(p.quiet.end) ? p.quiet.end : "09:00" };
      if (p.lost_reasons) s.lost_reasons = listOf(p.lost_reasons);
      if (p.require_2fa_roles !== undefined) s.require_2fa_roles = arr(p.require_2fa_roles).filter(r => ROLES.includes(r));
      if (p.site_url !== undefined) s.site_url = clean(p.site_url, 300).replace(/\/+$/, "");
      if (p.deposit_approval !== undefined) s.deposit_approval = !!p.deposit_approval;
      if (p.stuck_days) s.stuck_days = { qualified: Math.max(1, Number(p.stuck_days.qualified) || 3), registered: Math.max(1, Number(p.stuck_days.registered) || 2), kyc: Math.max(1, Number(p.stuck_days.kyc) || 2) };
      if (p.sla_reassign) s.sla_reassign = { enabled: !!p.sla_reassign.enabled, minutes: Math.max(5, Number(p.sla_reassign.minutes) || 30), max: Math.max(1, Math.min(5, Number(p.sla_reassign.max) || 2)) };
      if (p.recycle) s.recycle = { enabled: !!p.recycle.enabled, days: Math.max(1, Number(p.recycle.days) || 30), max: Math.max(1, Math.min(5, Number(p.recycle.max) || 1)), reasons: p.recycle.reasons !== undefined ? listOf(p.recycle.reasons) : s.recycle.reasons };
      ["broadcast_rate_per_min", "broadcast_cap_days"].forEach(k => { if (p[k] !== undefined) s[k] = Math.max(0, Number(p[k]) || 0); });
      if (p.auto_cap) s.auto_cap = { email: Math.max(0, Math.floor(Number(p.auto_cap.email) || 0)), whatsapp: Math.max(0, Math.floor(Number(p.auto_cap.whatsapp) || 0)) };
      if (p.broadcast_approval !== undefined) s.broadcast_approval = !!p.broadcast_approval;
      if (p.mis_email) { const all = [...new Set(arr(typeof p.mis_email.recipients === "string" ? p.mis_email.recipients.split(/[,;\s]+/) : p.mis_email.recipients).map(e => lc(String(e).trim())).filter(Boolean))], bad = all.filter(e => !EMAIL_RE.test(e));
        if (bad.length) throw new CrmError("Daily MIS email: not a valid email address: " + bad.join(", "), 422, { "mis_email.recipients": "Invalid" });
        if (all.length > 20) throw new CrmError("Daily MIS email: up to 20 recipients.", 422, { "mis_email.recipients": "Too many" }); }
      if (p.mis_email) s.mis_email = { enabled: !!p.mis_email.enabled, recipients: arr(typeof p.mis_email.recipients === "string" ? p.mis_email.recipients.split(/[,;\s]+/) : p.mis_email.recipients).map(e => lc(String(e).trim())).filter(e => EMAIL_RE.test(e)).filter((e, i, a) => a.indexOf(e) === i).slice(0, 20), hour: Math.max(0, Math.min(23, Number(p.mis_email.hour) || 0)) };
      if (p.portal) {
        const c = Object.assign(clone(DEFAULT_SETTINGS.portal), s.portal || {}), q = p.portal;
        ["brand", "legal_line", "risk_warning", "support_email", "default_server"].forEach(k => { if (q[k] !== undefined) c[k] = clean(q[k], k === "legal_line" || k === "risk_warning" ? 800 : 120); });
        if (q.enabled !== undefined) c.enabled = !!q.enabled; if (q.require_kyc_for_live !== undefined) c.require_kyc_for_live = !!q.require_kyc_for_live; if (q.email_mt5_password !== undefined && !!q.email_mt5_password !== (c.email_mt5_password !== false)) { c.email_mt5_password = !!q.email_mt5_password; logSecurity(u, "email_mt5_password_" + (c.email_mt5_password ? "on" : "off"), null, { detail: `MT5 password in the account-opened email switched ${c.email_mt5_password ? "on" : "off"}` }); }
        if (q.second_approval_over !== undefined) c.second_approval_over = Math.max(0, Number(q.second_approval_over) || 0);
        if (Array.isArray(q.account_types)) c.account_types = q.account_types.filter(t => t && clean(t.name)).slice(0, 12).map((t, i) => ({ id: clean(t.id, 20).toLowerCase().replace(/[^a-z0-9_]/g, "") || "acc" + i, name: clean(t.name, 40), desc: clean(t.desc, 120), min_deposit: Math.max(0, Number(t.min_deposit) || 0), leverages: arr(typeof t.leverages === "string" ? t.leverages.split(/[,\s]+/) : t.leverages).map(Number).filter(n => n > 0).slice(0, 10), currencies: arr(typeof t.currencies === "string" ? t.currencies.split(/[,\s]+/) : t.currencies).map(x => clean(x, 5).toUpperCase()).filter(Boolean).slice(0, 5), mt5_group: clean(t.mt5_group, 80), mt5_demo_group: clean(t.mt5_demo_group, 80) }));
        if (Array.isArray(q.methods)) { const bad = q.methods.find(m => m && m.upi_id && !UPI_RE.test(String(m.upi_id).trim())); if (bad) throw new CrmError(`${bad.name || "UPI"}: “${bad.upi_id}” isn't a UPI ID (it looks like name@bank).`, 422);
          const big = q.methods.find(m => m && m.qr && String(m.qr).length >= 550000); if (big) throw new CrmError("The QR image is too large: use a PNG or JPG under 400 KB.", 422); }
        if (q.fx) { const f = c.fx || {}; c.fx = Object.assign({}, f, { mode: q.fx.mode === "manual" ? "manual" : "auto", manual_inr: Math.max(0, Math.min(1000, Number(q.fx.manual_inr) || 0)), deposit_margin: Math.max(0, Math.min(10, Number(q.fx.deposit_margin) || 0)), withdraw_margin: Math.max(0, Math.min(10, Number(q.fx.withdraw_margin) || 0)) });
          if (c.fx.mode === "manual" && !(c.fx.manual_inr > 0)) throw new CrmError("Enter the manual rate (₹ for 1 USD).", 422); }
        if (Array.isArray(q.methods)) c.methods = q.methods.filter(m => m && clean(m.name)).slice(0, 20).map((m, i) => ({ id: clean(m.id, 20).toLowerCase().replace(/[^a-z0-9_]/g, "") || "m" + i, name: clean(m.name, 40), kind: ["bank", "card", "crypto", "ewallet", "upi", "offline", "localbank", "other"].includes(m.kind) ? m.kind : "other", currency: m.currency === "INR" ? "INR" : "USD",
          upi_id: UPI_RE.test(String(m.upi_id || "").trim()) ? String(m.upi_id).trim() : "", qr: /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(m.qr || "") && String(m.qr).length < 550000 ? m.qr : "", deposit: m.deposit !== false, withdraw: m.withdraw !== false, enabled: m.enabled !== false, min: Math.max(0, Number(m.min) || 0), max: Math.max(0, Number(m.max) || 0), eta: clean(m.eta, 60), instructions: clean(m.instructions, 1500), link: /^https:\/\//.test(m.link || "") ? clean(m.link, 400) : "", gateway: ["b2binpay", "cyrafa"].includes(m.gateway) ? m.gateway : "", gateway_wallet: clean(m.gateway_wallet, 40) }));
        if (q.platform_links) c.platform_links = Object.fromEntries(["windows", "ios", "android", "web"].map(k => [k, /^https:\/\//.test(q.platform_links[k] || "") ? clean(q.platform_links[k], 400) : c.platform_links[k]]));
        s.portal = c;
      }
      if (p.email_logo_url !== undefined) { const u = clean(p.email_logo_url, 400); if (u && !/^https:\/\/[^\s]+\.(png|jpe?g)(\?[^\s]*)?$/i.test(u)) throw new CrmError("The email logo must be a hosted https PNG or JPG. Gmail blocks SVG.", 422, { email_logo_url: "PNG or JPG" }); s.email_logo_url = u; }
      if (p.email) { const q = p.email, e = Object.assign({}, s.email || {}), url = v => (/^https?:\/\/[^\s"'<>]+$/i.test(clean(v, 300)) ? clean(v, 300) : "");
        ["header_color", "button_color"].forEach(k => { if (q[k] !== undefined) e[k] = /^#[0-9a-f]{6}$/i.test(q[k]) ? q[k] : ""; });
        ["help_line", "legal_line", "risk_warning", "address"].forEach(k => { if (q[k] !== undefined) e[k] = clean(q[k], 800); });
        if (q.website !== undefined) e.website = url(q.website);
        if (q.social) e.social = Object.fromEntries(["facebook", "instagram", "linkedin", "x", "youtube"].map(k => [k, url(q.social[k])]));
        s.email = e; }
      if (p.lifecycle) s.lifecycle = { dormant_days: Math.max(7, Number(p.lifecycle.dormant_days) || 30) };
      if (p.ib) { const c = ibCfg(), q = p.ib; s.ib = Object.assign({}, settings().ib || {}, { run_mode: q.run_mode !== undefined ? (q.run_mode === "live" ? "live" : "daily") : c.run_mode,
          run_time: q.run_time !== undefined && /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(q.run_time)) ? String(q.run_time).padStart(5, "0") : c.run_time, enabled: q.enabled !== undefined ? !!q.enabled : c.enabled, payout_min: q.payout_min !== undefined ? Math.max(1, Number(q.payout_min) || 50) : c.payout_min, click_days: q.click_days !== undefined ? Math.max(30, Math.min(730, Number(q.click_days) || 180)) : c.click_days,
          agreement_version: q.agreement_version !== undefined ? clean(q.agreement_version, 20) || c.agreement_version : c.agreement_version, agreement_text: q.agreement_text !== undefined ? String(q.agreement_text || "").replace(/\u0000/g, "").slice(0, 20000) : c.agreement_text,
          symbol_groups: Array.isArray(q.symbol_groups) ? q.symbol_groups.filter(g => g && SYMBOL_GROUPS.includes(g.group) && clean(g.pattern, 200) && (() => { try { new RegExp(g.pattern); return true; } catch (e) { return false; } })()).map(g => ({ group: g.group, pattern: clean(g.pattern, 200) })).slice(0, 30) : c.symbol_groups }); }
      if (p.mt5) { const before = !!(s.mt5 || {}).account_creation_enabled; s.mt5 = Object.assign({}, DEFAULT_SETTINGS.mt5, s.mt5);
        if (p.mt5.account_creation_enabled !== undefined) s.mt5.account_creation_enabled = !!p.mt5.account_creation_enabled;
        if (p.mt5.auto_demo !== undefined) s.mt5.auto_demo = !!p.mt5.auto_demo;
        if (p.mt5.money_enabled !== undefined && !!p.mt5.money_enabled !== !!s.mt5.money_enabled) {
          if (u.role !== "admin") throw new CrmError("Only an admin can switch MT5 money posting on or off.", 403);
          s.mt5.money_enabled = !!p.mt5.money_enabled; logSecurity(u, s.mt5.money_enabled ? "mt5_money_on" : "mt5_money_off", null, { detail: `MT5 money posting switched ${s.mt5.money_enabled ? "on" : "off"}` }); }
        if (p.mt5.money_second_over !== undefined) { if (u.role !== "admin") throw new CrmError("Only an admin can change the second-approval limit.", 403); s.mt5.money_second_over = Math.max(0, Math.min(1000000, Number(p.mt5.money_second_over) || 0)); }
        if (p.mt5.demo_group !== undefined) s.mt5.demo_group = clean(p.mt5.demo_group, 64);
        if (p.mt5.demo_server !== undefined) s.mt5.demo_server = clean(p.mt5.demo_server, 60) || "AbselMarkets-Demo";
        if (p.mt5.demo_inactive_days !== undefined) s.mt5.demo_inactive_days = Math.max(1, Math.min(90, Math.round(Number(p.mt5.demo_inactive_days) || 7)));
        if (p.mt5.client_demo) { // client demo: practice balances and leverages the client can pick (Dec 24)
          const cd = p.mt5.client_demo, nums = v => [...new Set(String(Array.isArray(v) ? v.join(",") : v || "").split(/[\s,]+/).map(Number).filter(n => n > 0 && isFinite(n)).map(n => Math.round(n)))].sort((a, b) => a - b);
          const max = Math.round(Number(cd.max)); if (!(max >= 100 && max <= 1000000)) throw new CrmError("Maximum demo balance: 100 to 1,000,000.", 422, { client_demo_max: "100 to 1,000,000" });
          const bal = nums(cd.balances).filter(n => n <= max); if (!bal.length) throw new CrmError("Enter at least one demo balance up to the maximum.", 422, { client_demo_balances: "e.g. 1000, 5000" });
          const lev = nums(cd.leverages).filter(n => n >= 1 && n <= 3000); if (!lev.length) throw new CrmError("Enter at least one demo leverage, e.g. 50, 100, 500.", 422, { client_demo_leverages: "e.g. 50, 100, 500" });
          const ld = Math.round(Number(cd.leverage_default)); s.mt5.client_demo = { balances: bal, max, leverages: lev, leverage_default: lev.includes(ld) ? ld : lev[lev.length - 1] };
        }
        if (p.mt5.money_otp_email !== undefined) { if (u.role !== "admin") throw new CrmError("Only an admin can change where the MT5 money codes go.", 403);
          const em = clean(p.mt5.money_otp_email, 200).toLowerCase(); if (em && !EMAIL_RE.test(em)) throw new CrmError("Enter a valid email for the MT5 money codes.", 422, { money_otp_email: "Valid email needed" });
          if (em !== (s.mt5.money_otp_email || "")) logSecurity(u, "mt5_money_otp_email", null, { detail: `MT5 money codes now go to ${em || "the person who enters the operation"}` }); s.mt5.money_otp_email = em; }
        if (p.mt5.match_after_hours !== undefined) s.mt5.match_after_hours = Math.max(0.25, Math.min(168, Number(p.mt5.match_after_hours) || 2));
        delete s.mt5.writes_enabled; // the old switch also moved money in MT5; it no longer exists
        if (before !== s.mt5.account_creation_enabled) logSecurity(u, s.mt5.account_creation_enabled ? "mt5_accounts_on" : "mt5_accounts_off", null, { detail: `MT5 account creation switched ${s.mt5.account_creation_enabled ? "on" : "off"} (before: ${before ? "on" : "off"})` }); }
      if (p.bonus) { const b = Object.assign({}, DEFAULT_SETTINGS.bonus, s.bonus), n = (v, d, min = 0) => v === undefined ? d : Math.max(min, Number(v) || 0);
        s.bonus = { enabled: p.bonus.enabled !== undefined ? !!p.bonus.enabled : b.enabled, amount: n(p.bonus.amount, b.amount, 1), require_kyc: p.bonus.require_kyc !== undefined ? !!p.bonus.require_kyc : b.require_kyc, expiry_days: n(p.bonus.expiry_days, b.expiry_days, 1),
          min_lots: n(p.bonus.min_lots, b.min_lots), max_profit: n(p.bonus.max_profit, b.max_profit), monthly_cap: n(p.bonus.monthly_cap, b.monthly_cap), withdraw_needs_deposit: p.bonus.withdraw_needs_deposit !== undefined ? !!p.bonus.withdraw_needs_deposit : b.withdraw_needs_deposit }; }
      store.put("settings", s); return clone(s);
    }

    /* ---------- import / export ---------- */
    /* ---------- untouched leads: the only ones that bulk tools and uploads may move between agents ---------- */
    const PROTECT = { deposit: "Deposit pending / funded", registered: "Registered / KYC", called: "Called / spoken to", follow_up: "Follow-up booked", worked: "Agent notes or messages", closed: "Lost / invalid" };
    // Leads an agent has worked on: their own calls, notes, messages, deposits, demo, checklist, files; open follow-ups they booked
    function workedSets() {
      const WORK = new Set(["call", "note", "deposit", "demo", "bonus", "checklist", "file", "message"]), worked = new Set(), follow = new Set();
      store.all("activities").forEach(a => { if (WORK.has(a.type) && a.user_id && a.user_id !== "system" && a.user_id !== "client") worked.add(a.lead_id); });
      store.all("tasks").forEach(t => { if (!t.done_at && !t.auto) follow.add(t.lead_id); });
      return { worked, follow };
    }
    // "" = untouched (may move); otherwise the reason it stays with its agent
    function protectReason(l, ws) {
      if (l.funded_at || l.stage === "funded" || l.deposit_pending || (l.deposit_amount || 0) > 0) return "deposit";
      if (l.client_id || l.stage === "registered" || l.stage === "kyc") return "registered";
      if (l.stage === "lost" || l.stage === "invalid") return "closed";
      if (l.stage !== "new" || l.attempts || l.connected_calls || l.first_contact_at) return "called";
      if (ws.follow.has(l.id)) return "follow_up";
      if (ws.worked.has(l.id)) return "worked";
      return "";
    }
    const salesAgent = id => { const x = id && store.get("users", id); if (!x || x.active === false || !isSalesRole(x.role)) throw new CrmError("Choose an active sales team member."); return x; };
    // One notification per agent for a bulk move instead of one per lead
    function notifyBulk(gained, lost, by, why) {
      Object.entries(gained).forEach(([id, n]) => notify(id, `${n} lead${n === 1 ? "" : "s"} assigned to you (${why}, by ${userName(by.id)})`, null, "lead"));
      Object.entries(lost).forEach(([id, n]) => notify(id, `${n} uncalled lead${n === 1 ? " was" : "s were"} taken back from you (${why}, by ${userName(by.id)})`, null, "lead"));
    }
    const fillFrom = (l, f) => { let ch = 0; ["email", "city", "area", "language", "interest", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach(k => { if (!l[k] && f[k]) { l[k] = f[k]; ch++; } }); return ch; };

    /* Upload a spreadsheet.
       o.owner_id: give the leads to this agent (else route by territory)
       o.existing: "update" (default) = a lead with the same phone or email is updated and (if untouched) assigned, no duplicate;
                   "skip" = leave existing leads alone; "repeat" = create a repeat lead (old behaviour)
       o.batch: name of this upload (filter and take back by it later)
       o.take_back: with owner_id, first take this agent's untouched leads back to the pool
       o.dry_run: only count what would happen (the preview) */
    function importLeads(u, rows, o = {}) {
      need(u, x => isMgr(x) || isMktMgr(x), "Only managers can import leads.");
      const mode = ["update", "skip", "repeat"].includes(o.existing) ? o.existing : "update", dry = !!o.dry_run;
      const owner = o.owner_id ? salesAgent(o.owner_id) : null;
      const d = new Date(nowMs() + tz() * 60000), batch = clean(o.batch, 80) || `Upload ${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`;
      const res = { batch, rows: arr(rows).slice(0, 5000).length, created: 0, existing: 0, updated: 0, assigned: 0, moved_from_others: 0, same_owner: 0, kept: [], skipped: 0, in_file_repeats: 0, failed: [], took_back: 0, messages: false, dry_run: dry };
      if (o.take_back && owner) {
        const ws0 = workedSets(), mine = store.all("leads").filter(l => l.owner_id === owner.id && !protectReason(l, ws0));
        res.took_back = mine.length;
        if (!dry) { mine.forEach(l => { setOwner(l, null, u, `Taken back before upload "${batch}"`, { silent: true }); saveLead(l); }); if (mine.length) notifyBulk({}, { [owner.id]: mine.length }, u, `before upload "${batch}"`); }
      }
      const ws = workedSets(), gained = {}, lost = {};
      let n = 0; const email = new Map(), phone = new Map(), refs = new Set(), jobs = new Set(), inFile = new Set();
      const add = l => { const e = { id: l.id, i: n++ }; if (l.email && !email.has(l.email)) email.set(l.email, e); if (l.phone_key && l.phone_key.length >= 7 && !phone.has(l.phone_key)) phone.set(l.phone_key, e); if (l.reference) refs.add(l.reference); };
      store.all("leads").forEach(add); store.all("jobs").forEach(j => jobs.add(j.rule_id + "|" + j.lead_id));
      BATCH = { email, phone, refs, jobs, add };
      try {
        arr(rows).slice(0, 5000).forEach((r, i) => {
          let f; try { f = normalize(Object.assign({ form: "import" }, r)); validate(f, { requireEmail: false }); }
          catch (e) { res.failed.push({ row: i + 2, error: e.fields ? Object.values(e.fields).join(", ") : e.message }); return; }
          const pk = phoneKey(f.dial_code, f.phone);
          const hit = mode === "repeat" ? null : [f.email && email.get(f.email), pk.length >= 7 && phone.get(pk)].filter(Boolean).sort((a, b) => a.i - b.i)[0];
          if (hit && inFile.has(hit.id)) { res.in_file_repeats++; return; } // the same person twice in this file
          const l = hit && store.get("leads", hit.id);
          if (l) {
            res.existing++;
            if (mode === "skip") { res.skipped++; return; }
            if (!dry) { const ch = fillFrom(l, f); l.batches = [...new Set(arr(l.batches).concat([batch]))]; activity(l, u, "edit", { label: `In upload "${batch}"${ch ? ` (${ch} empty field${ch === 1 ? "" : "s"} filled)` : ""}` }); res.updated++; }
            inFile.add(l.id);
            const prev = l.owner_id, why = protectReason(l, ws);
            let to = undefined; // undefined = no change
            if (owner) { if (prev === owner.id) res.same_owner++; else if (!prev || !why) to = owner; else res.kept.push({ reference: l.reference, name: l.first_name + " " + l.last_name, owner: userName(prev), reason: PROTECT[why] }); }
            else if (!prev && !why) to = "route";
            if (to !== undefined) {
              res.assigned++; if (prev) res.moved_from_others++;
              if (!dry) {
                const target = to === "route" ? pickOwner(l) : { owner: to, via: `Upload "${batch}"` };
                setOwner(l, target.owner, u, target.via + (prev ? ` (was ${userName(prev)}, untouched)` : ""), { silent: true });
                if (target.owner) gained[target.owner.id] = (gained[target.owner.id] || 0) + 1; if (prev) lost[prev] = (lost[prev] || 0) + 1;
                if (target.owner) fire("lead_assigned", l, { no_messages: "imported" });
              }
            }
            if (!dry) saveLead(l);
            return;
          }
          if (dry) { const id = "new" + i; add({ id, email: f.email, phone_key: pk }); inFile.add(id); res.created++; return; }
          const nl = createLead(u, Object.assign({ form: "import" }, r), { source: "import", requireEmail: false, owner_id: owner ? owner.id : undefined, noMessages: true, batch, silentAssign: true, via: `Upload "${batch}"` });
          inFile.add(nl.id); res.created++; if (nl.owner_id) gained[nl.owner_id] = (gained[nl.owner_id] || 0) + 1;
        });
      } finally { BATCH = null; }
      if (!dry) notifyBulk(gained, lost, u, `upload "${batch}"`);
      res.kept = res.kept.slice(0, 500);
      return res;
    }
    function listBatches(u) {
      need(u, x => isMgr(x) || isMktMgr(x));
      const m = new Map(); store.all("leads").forEach(l => arr(l.batches).forEach(b => m.set(b, (m.get(b) || 0) + 1)));
      return [...m].map(([name, leads]) => ({ name, leads })).sort((a, b) => b.name.localeCompare(a.name)).slice(0, 300);
    }
    /* Move leads between agents. Only untouched leads move; the rest are counted by reason and stay.
       p.ids or p.filter (the Leads list filter: all matching leads, not just one page)
       p.action: "pool" | "agent" (p.to) | "split" (p.agents: evenly, in turn); p.dry_run: preview */
    function bulkReassign(u, p = {}) {
      need(u, isMgr, "Only sales managers can move leads between agents.");
      const ws = workedSets(), dry = !!p.dry_run;
      const leads = p.ids ? arr(p.ids).map(id => store.get("leads", id)).filter(l => l && canSee(u, l)) : filterLeads(u, p.filter || {});
      const res = { matched: leads.length, movable: 0, moved: 0, protected: {}, by_agent: {}, dry_run: dry };
      let targets = [];
      if (p.action === "agent") targets = [salesAgent(p.to)];
      else if (p.action === "split") { targets = arr(p.agents).map(salesAgent); if (!targets.length) throw new CrmError("Choose at least one agent to share the leads between."); }
      else if (p.action !== "pool") throw new CrmError("Choose where the leads go.");
      const movable = [];
      leads.forEach(l => { const why = protectReason(l, ws); if (why) res.protected[PROTECT[why]] = (res.protected[PROTECT[why]] || 0) + 1; else movable.push(l); });
      res.movable = movable.length;
      movable.sort((a, b) => a.created_at.localeCompare(b.created_at));
      const gained = {}, lost = {}, label = p.action === "pool" ? "Taken back to the pool" : p.action === "agent" ? "Moved" : "Shared between agents";
      // Split evenly: each chosen agent ends up with an equal share; a lead already with one of them stays while they're under their share
      const plan = new Map();
      if (p.action === "split") {
        const share = Math.ceil(movable.length / targets.length), count = new Map(targets.map(t => [t.id, 0])), rest = [];
        movable.forEach(l => { if (count.has(l.owner_id) && count.get(l.owner_id) < share) { count.set(l.owner_id, count.get(l.owner_id) + 1); plan.set(l.id, store.get("users", l.owner_id)); } else rest.push(l); });
        rest.forEach(l => { const t = targets.slice().sort((a, b) => count.get(a.id) - count.get(b.id))[0]; count.set(t.id, count.get(t.id) + 1); plan.set(l.id, t); });
      }
      movable.forEach(l => {
        const to = p.action === "agent" ? targets[0] : p.action === "split" ? plan.get(l.id) : null;
        if ((to ? to.id : null) === (l.owner_id || null)) return;
        res.moved++; const key = to ? to.name : "Unassigned pool"; res.by_agent[key] = (res.by_agent[key] || 0) + 1;
        if (dry) return;
        const prev = l.owner_id;
        setOwner(l, to, u, `${label} by ${userName(u.id)}${prev ? " (was " + userName(prev) + ")" : ""}`, { silent: true });
        if (to) gained[to.id] = (gained[to.id] || 0) + 1; if (prev) lost[prev] = (lost[prev] || 0) + 1;
        saveLead(l); if (to) fire("lead_assigned", l);
      });
      if (!dry) notifyBulk(gained, lost, u, label.toLowerCase());
      return res;
    }
    // Find leads from a pasted list of phone numbers, emails or references (one per line, or separated by commas)
    function findLeadsByList(u, text) {
      need(u, isMgr);
      const tokens = [...new Set(String(text || "").split(/[\n\r,;\t]+/).map(t => t.trim()).filter(Boolean))].slice(0, 5000);
      const leads = store.all("leads").filter(l => canSee(u, l)), byEmail = new Map(), byPhone = new Map(), byRef = new Map();
      leads.forEach(l => { if (l.email && !byEmail.has(l.email)) byEmail.set(l.email, l); if (l.phone_key && l.phone_key.length >= 7 && !byPhone.has(l.phone_key)) byPhone.set(l.phone_key, l); byRef.set(l.reference, l); });
      const found = new Set(), not_found = [];
      tokens.forEach(t => {
        const l = /^AG-/i.test(t) ? byRef.get(t.toUpperCase()) : t.includes("@") ? byEmail.get(lc(t)) : digits(t).length >= 7 ? byPhone.get(digits(t).slice(-9)) : null;
        if (l) found.add(l.id); else not_found.push(t);
      });
      return { searched: tokens.length, ids: [...found], found: found.size, not_found: not_found.slice(0, 200), not_found_count: not_found.length };
    }
    function exportLeads(u, f) {
      need(u, x => isMgr(x) || isMktMgr(x), "Only managers can export leads.");
      const keep = []; let p = 1;
      for (;;) { const pg = listLeads(u, Object.assign({}, f, { pageSize: 200, page: p })); pg.rows.forEach(r => keep.push(r.id)); if (p * 200 >= pg.total) break; p++; }
      const cols = ["reference", "created_at", "stage", "temperature", "score", "owner", "first_name", "last_name", "email", "dial_code", "phone", "country", "city", "area", "interest", "experience", "capital", "expected_deposit", "deposit_amount", "account_id", "attempts", "connected_calls", "first_contact_at", "lost_reason", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref_code", "gclid", "fbclid"];
      const rows = keep.map(id => store.get("leads", id)).map(l => Object.assign({}, l, { owner: userName(l.owner_id), capital: (l.profile || {}).capital || "", expected_deposit: (l.profile || {}).expected_deposit || "" }));
      return { columns: cols, rows: rows.map(r => cols.map(c => r[c] == null ? "" : r[c])) };
    }

    /* ---------- reports ---------- */
    function scope(u, f) {
      f = Object.assign({}, f || {});
      const today = localDay(nowIso());
      if (!f.to) f.to = today;
      if (!f.from) f.from = localDay(new Date(nowMs() - 29 * 864e5).toISOString());
      if (u.role === "agent") f.agent = u.id;
      const inR = iso => { const d = localDay(iso); return d && d >= f.from && d <= f.to; };
      const leadOk = l => (!f.agent || l.owner_id === f.agent) && (!f.source || (l.utm_source || "direct") === f.source) && (!f.country || l.country === f.country) && !(f.exclude_samples && l.sample);
      const leads = store.all("leads").filter(leadOk);
      const leadIds = new Set(leads.map(l => l.id));
      const acts = store.all("activities").filter(a => leadIds.has(a.lead_id) && (!f.agent || a.user_id === f.agent || a.type === "message"));
      return { f, inR, leads, acts, cohort: leads.filter(l => inR(l.created_at)), leadIds };
    }
    function metricsFor(cohort) {
      const n = cohort.length, reached = k => cohort.filter(l => l.reached && l.reached[k]).length;
      const stl = cohort.filter(l => l.first_contact_at).map(l => (Date.parse(l.first_contact_at) - Date.parse(l.created_at)) / 60000);
      const funded = cohort.filter(l => l.reached && l.reached.funded);
      return { leads: n, contacted: cohort.filter(l => l.first_contact_at).length, connected: cohort.filter(l => l.first_connected_at).length, qualified: reached("qualified"), registered: reached("registered"), kyc: reached("kyc"), funded: funded.length, ftd_amount: sum(funded.map(l => l.deposit_amount)), conversion: pct(funded.length, n), median_speed_min: stl.length ? Math.round(median(stl)) : null, within_sla: pct(stl.filter(m => m <= settings().sla_minutes).length, n) };
    }
    function days(f) { const out = []; let d = Date.parse(f.from + "T00:00:00Z"); const e = Date.parse(f.to + "T00:00:00Z"); while (d <= e && out.length < 400) { out.push(new Date(d).toISOString().slice(0, 10)); d += 864e5; } return out; }
    function groupBy(list, key) { const m = new Map(); list.forEach(x => { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return m; }

    const REPORTS = {
      dashboard(u, s) {
        const { f, inR, leads, acts, cohort } = s, now = nowIso();
        const calls = acts.filter(a => a.type === "call" && inR(a.created_at));
        const wonInRange = leads.filter(l => l.funded_at && inR(l.funded_at));
        const regInRange = leads.filter(l => l.reached && l.reached.registered && inR(l.reached.registered));
        const openTasks = store.all("tasks").filter(t => !t.done_at && s.leadIds.has(t.lead_id) && (!f.agent || t.owner_id === f.agent));
        const m = metricsFor(cohort);
        const series = days(f).map(d => ({ d, leads: cohort.filter(l => localDay(l.created_at) === d).length, calls: calls.filter(a => localDay(a.created_at) === d).length, funded: wonInRange.filter(l => localDay(l.funded_at) === d).length }));
        const pipeline = STAGES.map(st => ({ k: st.id, label: st.label, n: leads.filter(l => l.stage === st.id).length }));
        const sources = [...groupBy(cohort, l => l.utm_source || "direct")].map(([k, v]) => ({ k, n: v.length, funded: v.filter(l => l.reached.funded).length })).sort((a, b) => b.n - a.n).slice(0, 6);
        const agents = isMgr(u) ? REPORTS.agents(u, s).rows.slice(0, 6) : [];
        return {
          range: f, kpis: Object.assign(m, {
            calls: calls.length, connected_calls: calls.filter(a => a.data.connected).length, talk_hours: Math.round(sum(calls.map(a => a.data.duration_sec)) / 360) / 10,
            registered_in_range: regInRange.length, funded_in_range: wonInRange.length, ftd_in_range: sum(wonInRange.map(l => l.deposit_amount)),
            uncontacted_now: leads.filter(l => OPEN.has(l.stage) && !l.attempts).length, overdue_now: openTasks.filter(t => t.due_at < now).length,
            unassigned_now: isMgr(u) ? leads.filter(l => !l.owner_id && OPEN.has(l.stage)).length : 0, hot_now: leads.filter(l => OPEN.has(l.stage) && l.temperature === "hot").length,
          }), series, pipeline, sources, agents,
        };
      },
      funnel(u, s) {
        const m = metricsFor(s.cohort);
        const steps = [["leads", "Leads"], ["contacted", "Call attempted"], ["connected", "Spoke to client"], ["qualified", "Qualified"], ["registered", "Registered"], ["kyc", "KYC verified"], ["funded", "Funded (FTD)"]];
        return { range: s.f, steps: steps.map(([k, label], i) => ({ k, label, n: m[k], of_total: pct(m[k], m.leads), of_prev: i ? pct(m[k], m[steps[i - 1][0]]) : 100 })), metrics: m };
      },
      agents(u, s) {
        const { inR } = s, now = nowIso();
        const team = store.all("users").filter(x => x.role === "agent" || s.leads.some(l => l.owner_id === x.id)).filter(x => !s.f.agent || x.id === s.f.agent);
        const rows = team.map(x => {
          const mine = s.leads.filter(l => l.owner_id === x.id), cohort = mine.filter(l => inR(l.assigned_at || l.created_at));
          const calls = s.acts.filter(a => a.type === "call" && a.user_id === x.id && inR(a.created_at));
          const con = calls.filter(a => a.data.connected);
          const wonAll = mine.filter(l => l.funded_at && inR(l.funded_at)), won = wonAll.filter(l => !l.ib_client); // IB-referred FTDs are counted apart
          const reg = mine.filter(l => l.reached.registered && inR(l.reached.registered));
          const stl = cohort.filter(l => l.first_contact_at).map(l => (Date.parse(l.first_contact_at) - Date.parse(l.assigned_at || l.created_at)) / 60000).filter(v => v >= 0);
          const tasks = store.all("tasks").filter(t => t.owner_id === x.id);
          const workDays = new Set(calls.map(a => localDay(a.created_at))).size || 0;
          return {
            id: x.id, name: x.name, role: x.role, team: x.team || "", active: x.active !== false,
            assigned: cohort.length, open_leads: mine.filter(l => OPEN.has(l.stage)).length,
            contacted_pct: pct(cohort.filter(l => l.first_contact_at).length, cohort.length),
            calls: calls.length, connected: con.length, connect_rate: pct(con.length, calls.length), calls_per_day: workDays ? Math.round(calls.length / workDays) : 0,
            talk_min: Math.round(sum(calls.map(a => a.data.duration_sec)) / 60), avg_call_sec: con.length ? Math.round(sum(con.map(a => a.data.duration_sec)) / con.length) : 0,
            median_speed_min: stl.length ? Math.round(median(stl)) : null,
            notes: s.acts.filter(a => a.type === "note" && a.user_id === x.id && inR(a.created_at)).length,
            messages: s.acts.filter(a => a.type === "message" && a.user_id === x.id && inR(a.created_at)).length,
            tasks_done: tasks.filter(t => t.done_at && inR(t.done_at) && t.outcome !== "cancelled").length, overdue_now: tasks.filter(t => !t.done_at && t.due_at < now).length,
            registered: reg.length, funded: won.length, ib_ftd: wonAll.length - won.length, conversion: pct(cohort.filter(l => l.reached.funded).length, cohort.length), ftd_amount: sum(won.map(l => l.deposit_amount)),
            target_ftd: x.target_ftd || 0, target_pct: x.target_ftd ? pct(won.length, x.target_ftd) : null,
          };
        }).sort((a, b) => b.funded - a.funded || b.ftd_amount - a.ftd_amount || b.connected - a.connected);
        return { range: s.f, rows };
      },
      sources(u, s) {
        const by = (k) => [...groupBy(s.cohort, k)].map(([key, list]) => Object.assign({ key }, metricsFor(list))).sort((a, b) => b.leads - a.leads);
        return { range: s.f, sources: by(l => l.utm_source || "direct"), campaigns: by(l => (l.utm_source || "direct") + " / " + (l.utm_campaign || "(none)")), interests: by(l => l.interest || "(not set)") };
      },
      geo(u, s) {
        const owners = list => [...new Set(list.map(l => userName(l.owner_id)))].slice(0, 4).join(", ");
        const countries = [...groupBy(s.cohort, l => l.country || "(unknown)")].map(([key, list]) => Object.assign({ key, agents: owners(list) }, metricsFor(list))).sort((a, b) => b.leads - a.leads);
        const cities = [...groupBy(s.cohort, l => (l.city || "(no city)") + ", " + (l.country || ""))].map(([key, list]) => Object.assign({ key, agents: owners(list) }, metricsFor(list))).sort((a, b) => b.leads - a.leads).slice(0, 50);
        const territories = store.all("rules").map(r => { const list = s.cohort.filter(l => ruleMatches(r.match, l)); return Object.assign({ key: r.name, agents: arr(r.agents).map(userName).join(", ") }, metricsFor(list)); });
        return { range: s.f, countries, cities, territories };
      },
      calls(u, s) {
        const calls = s.acts.filter(a => a.type === "call" && s.inR(a.created_at));
        const outcomes = OUTCOMES.map(o => ({ k: o.id, label: o.label, connected: !!o.connected, n: calls.filter(a => a.data.outcome === o.id).length }));
        const heat = Array.from({ length: 7 }, () => Array(24).fill(0)), heatCon = Array.from({ length: 7 }, () => Array(24).fill(0));
        calls.forEach(a => { const [h, d] = localHourDow(a.created_at); heat[d][h]++; if (a.data.connected) heatCon[d][h]++; });
        const daily = days(s.f).map(d => { const c = calls.filter(a => localDay(a.created_at) === d); return { d, calls: c.length, connected: c.filter(a => a.data.connected).length, talk_min: Math.round(sum(c.map(a => a.data.duration_sec)) / 60) }; });
        const con = calls.filter(a => a.data.connected);
        return { range: s.f, total: calls.length, connected: con.length, connect_rate: pct(con.length, calls.length), avg_talk_sec: con.length ? Math.round(sum(con.map(a => a.data.duration_sec)) / con.length) : 0, outcomes, heat, heat_connected: heatCon, daily,
          recent: calls.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 40).map(a => ({ at: a.created_at, agent: userName(a.user_id), lead: brief(store.get("leads", a.lead_id)), outcome: a.data.outcome, duration_sec: a.data.duration_sec, notes: a.data.notes })) };
      },
      discovery(u, s) {
        const calls = s.acts.filter(a => a.type === "call" && s.inR(a.created_at) && a.data.qa);
        const count = (field) => { const m = {}; calls.forEach(a => arr(a.data.qa[field]).forEach(v => (m[v] = (m[v] || 0) + 1))); return Object.entries(m).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n); };
        const prof = (field) => { const m = {}; s.cohort.forEach(l => { const v = (l.profile || {})[field]; arr(v).forEach(x => (m[x] = (m[x] || 0) + 1)); }); return Object.entries(m).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n); };
        const objWon = {}; s.cohort.forEach(l => arr((l.profile || {}).objections).forEach(o => { objWon[o] = objWon[o] || { n: 0, won: 0 }; objWon[o].n++; if (l.reached.funded) objWon[o].won++; }));
        return { range: s.f, objections: count("objections").map(o => Object.assign(o, { converted_pct: objWon[o.k] ? pct(objWon[o.k].won, objWon[o.k].n) : 0 })), capital: prof("capital"), instruments: prof("instruments"), timeline: prof("timeline"), account_type: prof("account_type"), experience: prof("experience"), brokers: prof("current_broker").slice(0, 12),
          questions: calls.filter(a => a.data.qa.questions).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 40).map(a => ({ at: a.created_at, agent: userName(a.user_id), lead: brief(store.get("leads", a.lead_id)), text: a.data.qa.questions })) };
      },
      lost(u, s) {
        const lost = s.leads.filter(l => l.stage === "lost" && s.acts.some(a => a.lead_id === l.id && a.type === "stage" && a.data.to === "lost" && s.inR(a.created_at)));
        const reasons = [...groupBy(lost, l => l.lost_reason || "(none)")].map(([k, v]) => ({ k, n: v.length })).sort((a, b) => b.n - a.n);
        const byAgent = [...groupBy(lost, l => userName(l.owner_id))].map(([k, v]) => ({ k, n: v.length })).sort((a, b) => b.n - a.n);
        return { range: s.f, total: lost.length, reasons, by_agent: byAgent, invalid: s.leads.filter(l => l.stage === "invalid").length };
      },
      mis(u, s) {
        const g = s.f.group || "day";
        const bucket = iso => { const d = localDay(iso); if (g === "month") return d.slice(0, 7); if (g === "week") { const t = new Date(d + "T00:00:00Z"); const dow = (t.getUTCDay() + 6) % 7; return new Date(t.getTime() - dow * 864e5).toISOString().slice(0, 10); } return d; };
        const keys = [...new Set(days(s.f).map(d => bucket(d + "T12:00:00Z")))];
        const calls = s.acts.filter(a => a.type === "call" && s.inR(a.created_at)), msgs = s.acts.filter(a => a.type === "message" && s.inR(a.created_at) && a.data.direction !== "in");
        const rows = keys.map(k => {
          const c = calls.filter(a => bucket(a.created_at) === k), cohort = s.cohort.filter(l => bucket(l.created_at) === k);
          const reg = s.leads.filter(l => l.reached.registered && s.inR(l.reached.registered) && bucket(l.reached.registered) === k);
          const won = s.leads.filter(l => l.funded_at && s.inR(l.funded_at) && bucket(l.funded_at) === k);
          return { period: k, new_leads: cohort.length, contacted: s.leads.filter(l => l.first_contact_at && s.inR(l.first_contact_at) && bucket(l.first_contact_at) === k).length, calls: c.length, connected: c.filter(a => a.data.connected).length, talk_min: Math.round(sum(c.map(a => a.data.duration_sec)) / 60), qualified: s.leads.filter(l => l.reached.qualified && s.inR(l.reached.qualified) && bucket(l.reached.qualified) === k).length, registered: reg.length, funded: won.length, ftd_amount: sum(won.map(l => l.deposit_amount)), messages: msgs.filter(a => bucket(a.created_at) === k).length };
        });
        const total = rows.reduce((t, r) => { Object.keys(r).forEach(k => { if (k !== "period") t[k] = (t[k] || 0) + r[k]; }); return t; }, { period: "Total" });
        return { range: s.f, group: g, rows, total };
      },
      automation(u, s) {
        const jobs = store.all("jobs").filter(j => s.leadIds.has(j.lead_id) && s.inR(j.created_at));
        const msgs = store.all("messages").filter(m => s.leadIds.has(m.lead_id) && s.inR(m.created_at));
        const rules = store.all("automations").map(r => { const j = jobs.filter(x => x.rule_id === r.id), m = msgs.filter(x => x.rule_id === r.id); return { id: r.id, name: r.name, active: r.active !== false, scheduled: j.length, done: j.filter(x => x.status === "done").length, skipped: j.filter(x => x.status === "skipped" || x.status === "cancelled").length, pending: j.filter(x => x.status === "pending").length, sent: m.filter(x => ["sent", "delivered", "read", "simulated"].includes(x.status)).length, failed: m.filter(x => x.status === "failed" || x.status === "blocked").length }; });
        const channels = ["email", "whatsapp"].map(c => { const m = msgs.filter(x => x.channel === c && x.direction === "out"); return { k: c, total: m.length, sent: m.filter(x => ["sent", "simulated"].includes(x.status)).length, delivered: m.filter(x => x.status === "delivered").length, read: m.filter(x => x.status === "read").length, failed: m.filter(x => x.status === "failed" || x.status === "blocked").length, replies: msgs.filter(x => x.channel === c && x.direction === "in").length }; });
        return { range: s.f, rules, channels };
      },
    };
    function report(u, type, f) {
      if (!REPORTS[type]) throw new CrmError("Unknown report.");
      if (u.role === "agent" && !["dashboard", "funnel", "calls", "agents", "discovery", "mis", "deposits", "qa", "activity", "journey"].includes(type)) need(u, isMgr);
      if (!isSales(u) && ["agents", "calls", "qa", "activity", "discovery"].includes(type)) need(u, isMgr, "That report is for the sales team.");
      return REPORTS[type](u, scope(u, f));
    }

    /* =====================================================================
       SALES: verified first deposits
       ===================================================================== */
    function makeDeposit(l, u, d) {
      const dep = {
        id: newId("D"), lead_id: l.id, owner_id: l.owner_id, amount: Math.round((Number(d.amount) || 0) * 100) / 100, currency: settings().currency || "USD",
        method: clean(d.method, 40), tx_ref: clean(d.tx_ref, 80), account_id: clean(d.account_id || l.account_id, 40),
        deposited_at: d.deposited_at && !isNaN(Date.parse(d.deposited_at)) ? new Date(Date.parse(d.deposited_at)).toISOString() : nowIso(),
        proof_file_id: d.proof_file_id || null, note: clean(d.note, 500), status: "pending", is_ftd: true,
        created_by: u.id, created_at: nowIso(), verified_by: null, verified_at: null, reject_reason: "",
      };
      store.put("deposits", dep); return dep;
    }
    function submitDeposit(u, leadId, d = {}) {
      const l = leadFor(u, leadId, true);
      if (l.stage === "funded") throw new CrmError("This client is already funded. Only the first deposit is tracked here.");
      if (store.all("deposits").some(x => x.lead_id === l.id && x.status === "pending")) throw new CrmError("A deposit for this client is already waiting for verification.");
      const amount = Number(d.amount);
      if (!(amount > 0)) throw new CrmError("Enter the deposit amount.", 422, { amount: "Required", deposit_amount: "Required" });
      if (d.deposited_at && Date.parse(d.deposited_at) > nowMs() + 3600e3) throw new CrmError("The deposit date can't be in the future.", 422, { deposited_at: "In the future" });
      if (d.proof_file_id) { const f = store.get("files", d.proof_file_id); if (!f || f.lead_id !== l.id) throw new CrmError("Upload the proof again."); }
      const dep = makeDeposit(l, u, Object.assign({}, d, { amount }));
      if (d.account_id && !l.account_id) l.account_id = clean(d.account_id, 40);
      l.deposit_pending = true;
      activity(l, u, "deposit", { status: "submitted", deposit_id: dep.id, amount: dep.amount, method: dep.method, tx_ref: dep.tx_ref });
      saveLead(l);
      if (!settings().deposit_approval || (isMgr(u) && d.verify)) return verifyDeposit(isMgr(u) ? u : SYSTEM, dep.id, true);
      store.all("users").filter(x => x.active !== false && (x.role === "manager" || x.role === "admin")).forEach(x => notify(x.id, `💰 FTD to verify: ${l.first_name} ${l.last_name} · $${dep.amount.toLocaleString()} (${userName(l.owner_id)})`, l.id, "deposit"));
      fire("deposit_submitted", l, { amount: "$" + dep.amount.toLocaleString(), method: dep.method, reference: dep.tx_ref || l.reference, account: dep.account_id || "" });
      return dep;
    }
    function applyVerifiedDeposit(l, dep, u) {
      dep.status = "verified"; dep.verified_by = u.id; dep.verified_at = nowIso(); store.put("deposits", dep);
      const from = setStage(l, u, "funded", { fromDeposit: true, deposit_amount: dep.amount, at: dep.deposited_at });
      l.deposit_amount = dep.amount; l.funded_at = dep.deposited_at; l.deposit_pending = false;
      if (dep.account_id && !l.account_id) l.account_id = dep.account_id;
      activity(l, u, "deposit", { status: "verified", deposit_id: dep.id, amount: dep.amount });
      if (dep.owner_id && dep.owner_id !== u.id) notify(dep.owner_id, `🎉 FTD verified: ${l.first_name} ${l.last_name} · $${dep.amount.toLocaleString()}`, l.id, "win");
      saveLead(l); if (from !== false) fire("stage_changed", l, { from, to: "funded" });
    }
    function verifyDeposit(u, id, approve, reason) {
      need(u, isMgr, "Only sales managers can verify deposits.");
      const dep = store.get("deposits", id); if (!dep) throw new CrmError("Deposit not found.", 404);
      if (dep.status !== "pending") throw new CrmError("This deposit was already " + dep.status + ".");
      const l = store.get("leads", dep.lead_id); if (!l) throw new CrmError("Lead not found.", 404);
      if (approve) {
        applyVerifiedDeposit(l, dep, u);
      } else {
        const why = clean(reason, 300); if (!why) throw new CrmError("Say why the deposit is rejected so the agent can fix it.", 422, { reason: "Required" });
        dep.status = "rejected"; dep.verified_by = u.id; dep.verified_at = nowIso(); dep.reject_reason = why; store.put("deposits", dep);
        l.deposit_pending = false;
        activity(l, u, "deposit", { status: "rejected", deposit_id: dep.id, amount: dep.amount, reason: why });
        [dep.owner_id, dep.created_by].filter((x, i, a) => x && a.indexOf(x) === i && x !== u.id).forEach(x => notify(x, `Deposit not verified for ${l.first_name} ${l.last_name}: ${why}`, l.id, "warn"));
        saveLead(l);
      }
      return Object.assign({}, dep);
    }
    function depositRow(d) {
      const l = store.get("leads", d.lead_id);
      return Object.assign({}, d, { lead: brief(l), owner_name: userName(d.owner_id), created_by_name: userName(d.created_by), verified_by_name: d.verified_by ? userName(d.verified_by) : "", source: l ? l.utm_source || "direct" : "", campaign: l ? l.utm_campaign || "" : "" });
    }
    function listDeposits(u, f = {}) {
      let rows = store.all("deposits").filter(d => { const l = store.get("leads", d.lead_id); return l && canSee(u, l) && (seesAll(u) || d.owner_id === u.id || d.created_by === u.id); });
      if (f.status) rows = rows.filter(d => d.status === f.status);
      if (f.owner && seesAll(u)) rows = rows.filter(d => d.owner_id === f.owner);
      rows.sort((a, b) => (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1) || b.created_at.localeCompare(a.created_at));
      return rows.slice(0, 500).map(depositRow);
    }

    /* ---------- files (deposit proof, documents) ---------- */
    const FILE_RE = /^data:(image\/(png|jpeg|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/;
    function uploadFile(u, leadId, f = {}) {
      const l = leadFor(u, leadId, true);
      const data = String(f.data || "");
      if (!FILE_RE.test(data)) throw new CrmError("Upload a JPG, PNG, WebP image or a PDF.");
      if (data.length > 3.2e6) throw new CrmError("That file is too big. Keep it under 2 MB (a phone screenshot is fine).");
      const rec = { id: newId("F"), lead_id: l.id, kind: clean(f.kind, 30) || "document", name: clean(f.name, 120) || "file", type: data.slice(5, data.indexOf(";")), size: Math.round(data.length * 0.75), data, created_by: u.id, created_at: nowIso() };
      store.put("files", rec);
      activity(l, u, "file", { file_id: rec.id, name: rec.name, kind: rec.kind }); saveLead(l);
      return { id: rec.id, name: rec.name, type: rec.type, size: rec.size };
    }
    function getFile(u, id) { const f = store.get("files", id); if (!f) throw new CrmError("File not found.", 404); leadFor(u, f.lead_id); return Object.assign({}, f); }

    /* =====================================================================
       SALES: pre-deposit checklist and pipeline
       ===================================================================== */
    function setChecklist(u, leadId, key, done, value) {
      const l = leadFor(u, leadId, true), item = CHECKLIST.find(c => c.id === key);
      if (!item || item.auto) throw new CrmError("That step is ticked automatically.");
      l.checklist = l.checklist || {};
      let from = false;
      if (done) {
        const entry = { at: nowIso(), by: u.id };
        if (item.input === "account_id") { const v = clean(value, 40); if (v) { entry.value = v; l.account_id = v; } }
        if (item.input === "method") { const v = clean(value, 40); if (!v) throw new CrmError("Choose the deposit method.", 422, { value: "Required" }); entry.value = v; }
        if (item.input === "promise") {
          const amount = Number(value && value.amount) || 0, at = value && Date.parse(value.date);
          if (!(amount > 0) || !at) throw new CrmError("Enter the promised amount and date.", 422, { value: "Required" });
          entry.value = { amount, date: new Date(at).toISOString() };
          l.promised_amount = amount; l.promised_at = entry.value.date;
          createTaskFor(l, u, { type: "call", title: `Deposit promised: $${amount.toLocaleString()}. Check it arrived`, due_at: entry.value.date });
        }
        l.checklist[key] = entry;
        activity(l, u, "checklist", { item: item.label, done: true, value: typeof entry.value === "object" ? `$${entry.value.amount} on ${entry.value.date.slice(0, 10)}` : entry.value || "" });
        if (item.stage && OPEN.has(l.stage) && STAGE_IDX[l.stage] < STAGE_IDX[item.stage]) from = setStage(l, u, item.stage, { account_id: entry.value });
      } else {
        if (!l.checklist[key]) return clone(l);
        delete l.checklist[key];
        activity(l, u, "checklist", { item: item.label, done: false });
      }
      saveLead(l); if (from !== false) fire("stage_changed", l, { from, to: l.stage });
      return clone(l);
    }
    function nextStep(l) {
      if (l.deposit_pending) return "Deposit waiting for verification";
      const c = l.checklist || {}, it = CHECKLIST.find(x => !x.auto && !c[x.id]);
      return it ? it.label : "Get the deposit and submit it";
    }
    function listPipeline(u, f = {}) {
      const st = settings(), now = nowMs();
      let rows = store.all("leads").filter(l => canSee(u, l) && ["qualified", "registered", "kyc"].includes(l.stage));
      if (u.role === "agent" || f.owner === "me") rows = rows.filter(l => l.owner_id === u.id); else if (f.owner && seesAll(u)) rows = rows.filter(l => l.owner_id === f.owner);
      const out = rows.map(l => {
        const days = (now - Date.parse(stageSince(l))) / 864e5, lim = (st.stuck_days || {})[l.stage] || 3;
        const done = CHECKLIST.filter(c => (l.checklist || {})[c.id]).length;
        return Object.assign(brief(l), { journey: journeyFlags(l), owner_id: l.owner_id, owner_name: userName(l.owner_id), checklist: l.checklist || {}, done, steps: CHECKLIST.length, next: nextStep(l), days_in_stage: Math.round(days * 10) / 10, stuck: !l.deposit_pending && days >= lim, deposit_pending: !!l.deposit_pending, promised_amount: l.promised_amount || 0, promised_at: l.promised_at || null, expected_deposit: (l.profile || {}).expected_deposit || 0, next_follow_up_at: l.next_follow_up_at, last_activity_at: l.last_activity_at });
      }).sort((a, b) => (b.deposit_pending - a.deposit_pending) || (b.stuck - a.stuck) || b.days_in_stage - a.days_in_stage);
      const by = k => out.reduce((m, r) => (m[r[k]] = (m[r[k]] || 0) + 1, m), {});
      return { rows: out, by_next: by("next"), by_stage: by("stage"), stuck: out.filter(r => r.stuck).length, pending: out.filter(r => r.deposit_pending).length, promised_total: sum(out.map(r => r.promised_amount)), expected_total: sum(out.map(r => r.expected_deposit)) };
    }

    /* =====================================================================
       SALES: monthly targets and leaderboard
       ===================================================================== */
    function targets(u, f = {}) {
      const today = localDay(nowIso()), month = /^\d{4}-\d{2}$/.test(f.month || "") ? f.month : today.slice(0, 7);
      const [y, mo] = month.split("-").map(Number), dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const elapsed = month < today.slice(0, 7) ? dim : month > today.slice(0, 7) ? 0 : Number(today.slice(8, 10));
      const inMonth = iso => iso && localDay(iso).slice(0, 7) === month;
      const isIb = d => !!(store.get("leads", d.lead_id) || {}).ib_client;
      const allDeps = store.all("deposits").filter(d => d.status === "verified" && inMonth(d.deposited_at)), deps = allDeps.filter(d => !isIb(d)), ibDeps = allDeps.filter(isIb);
      const pend = store.all("deposits").filter(d => d.status === "pending" && !isIb(d));
      const calls = store.all("activities").filter(a => a.type === "call" && inMonth(a.created_at));
      const people = store.all("users").filter(x => isSalesRole(x.role) && (x.active !== false || deps.some(d => d.owner_id === x.id)) && (x.role === "agent" || x.target_ftd || deps.some(d => d.owner_id === x.id)));
      const rows = people.map(x => {
        const mine = deps.filter(d => d.owner_id === x.id), n = mine.length, amt = sum(mine.map(d => d.amount));
        return { id: x.id, name: x.name, team: x.team || "", role: x.role, ftd: n, amount: amt, pending: pend.filter(d => d.owner_id === x.id).length, pending_amount: sum(pend.filter(d => d.owner_id === x.id).map(d => d.amount)),
          calls: calls.filter(a => a.user_id === x.id).length, target_ftd: x.target_ftd || 0, target_amount: x.target_amount || 0,
          pct: x.target_ftd ? pct(n, x.target_ftd) : null, amount_pct: x.target_amount ? pct(amt, x.target_amount) : null,
          projection: elapsed ? Math.round((n / elapsed) * dim * 10) / 10 : 0, me: x.id === u.id, ib_ftd: ibDeps.filter(d => d.owner_id === x.id).length };
      }).sort((a, b) => b.ftd - a.ftd || b.amount - a.amount || b.calls - a.calls);
      rows.forEach((r, i) => (r.rank = i + 1));
      const teams = [...groupBy(rows, r => r.team || "No team")].map(([team, list]) => ({ team, people: list.length, ftd: sum(list.map(r => r.ftd)), amount: sum(list.map(r => r.amount)), target_ftd: sum(list.map(r => r.target_ftd)), target_amount: sum(list.map(r => r.target_amount)), pending: sum(list.map(r => r.pending)) })).map(t => Object.assign(t, { pct: t.target_ftd ? pct(t.ftd, t.target_ftd) : null })).sort((a, b) => b.ftd - a.ftd);
      const total = { ftd: sum(rows.map(r => r.ftd)), amount: sum(rows.map(r => r.amount)), target_ftd: sum(rows.map(r => r.target_ftd)), target_amount: sum(rows.map(r => r.target_amount)), pending: sum(rows.map(r => r.pending)) };
      total.ib_ftd = ibDeps.length; total.ib_ftd_amount = sum(ibDeps.map(d => d.amount));
      total.pct = total.target_ftd ? pct(total.ftd, total.target_ftd) : null; total.projection = elapsed ? Math.round((total.ftd / elapsed) * dim) : 0;
      return { month, days_in_month: dim, elapsed, expected_pct: Math.round((elapsed / dim) * 100), rows, teams, total };
    }

    /* =====================================================================
       SALES: lead hygiene — do-not-contact list, duplicates, recycling, SLA
       ===================================================================== */
    const dncMatch = l => store.all("dnc").some(d => (d.phone_key && l.phone_key && l.phone_key.length >= 7 && d.phone_key === l.phone_key) || (d.email && l.email && d.email === l.email));
    function addDncFor(l, u, reason) {
      if (dncMatch(l)) return;
      store.put("dnc", { id: newId("X"), phone_key: l.phone_key || "", phone: "+" + digits(l.dial_code + l.phone), email: l.email || "", name: (l.first_name + " " + l.last_name).trim(), reason: clean(reason, 200), source: "lead", lead_id: l.id, created_by: u.id, created_at: nowIso() });
    }
    function removeDncFor(l) { store.all("dnc").filter(d => (d.phone_key && d.phone_key === l.phone_key) || (d.email && l.email && d.email === l.email)).forEach(d => store.remove("dnc", d.id)); }
    const dncPerm = u => isMgr(u) || isMktMgr(u);
    function listDnc(u) { need(u, x => dncPerm(x) || isMkt(x)); return store.all("dnc").sort((a, b) => b.created_at.localeCompare(a.created_at)).map(d => Object.assign({}, d, { by_name: userName(d.created_by) })); }
    function addDnc(u, p = {}) {
      need(u, dncPerm, "Only managers can change the do-not-contact list.");
      const key = phoneKey(p.dial_code, p.phone), email = lc(p.email);
      if (key.length < 7 && !EMAIL_RE.test(email)) throw new CrmError("Enter a phone number or an email.", 422, { phone: "Required" });
      const d = { id: newId("X"), phone_key: key.length >= 7 ? key : "", phone: key.length >= 7 ? "+" + digits(String(p.dial_code || "") + p.phone) : "", email: EMAIL_RE.test(email) ? email : "", name: clean(p.name, 80), reason: clean(p.reason, 200) || "Asked not to be contacted", source: "manual", created_by: u.id, created_at: nowIso() };
      store.put("dnc", d);
      let n = 0;
      store.all("leads").filter(l => !l.dnc && ((d.phone_key && l.phone_key === d.phone_key) || (d.email && l.email === d.email))).forEach(l => { l.dnc = true; activity(l, u, "edit", { fields: ["dnc"], changes: [{ field: "dnc", from: "false", to: "true (do-not-contact list)" }] }); saveLead(l); n++; });
      return { id: d.id, leads_updated: n };
    }
    function removeDnc(u, id) {
      need(u, dncPerm, "Only managers can change the do-not-contact list.");
      const d = store.get("dnc", id); if (!d) return { ok: true };
      store.remove("dnc", id);
      store.all("leads").filter(l => l.dnc && ((d.phone_key && l.phone_key === d.phone_key) || (d.email && l.email === d.email)) && !dncMatch(l)).forEach(l => { l.dnc = false; activity(l, u, "edit", { fields: ["dnc"], changes: [{ field: "dnc", from: "true", to: "false (removed from list)" }] }); saveLead(l); });
      return { ok: true };
    }
    function listOptOuts(u) {
      need(u, x => dncPerm(x) || isMkt(x));
      return store.all("leads").filter(l => l.unsubscribed && (l.unsubscribed.email || l.unsubscribed.whatsapp)).map(l => Object.assign(brief(l), { email: l.email, unsubscribed: l.unsubscribed, updated_at: l.updated_at, owner_name: userName(l.owner_id) })).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 500);
    }

    function duplicateGroups(u) {
      need(u, isMgr, "Only sales managers can merge leads.");
      const groups = dupGroupsAll(); // same order as "Merge all": the lead kept is first
      return groups.map(g => g.map(l => Object.assign(brief(l), { email: l.email, created_at: l.created_at, owner_name: userName(l.owner_id), attempts: l.attempts, source: l.utm_source || "direct", sample: !!l.sample })))
        .sort((a, b) => Math.max(...b.map(x => Date.parse(x.created_at))) - Math.max(...a.map(x => Date.parse(x.created_at)))).slice(0, 200);
    }
    // Every duplicate group, best lead first (client-area account, then furthest stage, then oldest)
    function dupGroupsAll() {
      const leads = store.all("leads"), parent = {}, find = x => (parent[x] === x || parent[x] === undefined ? (parent[x] = x) : (parent[x] = find(parent[x])));
      const byKey = {};
      leads.forEach(l => { [l.phone_key && l.phone_key.length >= 7 ? "p" + l.phone_key : null, l.email ? "e" + l.email : null].filter(Boolean).forEach(k => { if (byKey[k]) parent[find(l.id)] = find(byKey[k]); else byKey[k] = l.id; }); });
      return [...groupBy(leads, l => find(l.id))].map(([, g]) => g).filter(g => g.length > 1)
        .map(g => g.sort((a, b) => (b.client_id ? 1 : 0) - (a.client_id ? 1 : 0) || STAGE_RANK(b.stage) - STAGE_RANK(a.stage) || a.created_at.localeCompare(b.created_at)));
    }
    // Merge every duplicate group in one go. Groups where more than one lead has a client-area account are left for a manual check.
    function mergeAllDuplicates(u, o = {}) {
      need(u, isMgr, "Only sales managers can merge leads.");
      const res = { groups: 0, merged_groups: 0, leads_removed: 0, manual: 0, dry_run: !!o.dry_run };
      for (const g of dupGroupsAll()) {
        res.groups++;
        if (g.filter(l => l.client_id).length > 1) { res.manual++; continue; }
        res.merged_groups++; res.leads_removed += g.length - 1;
        if (!o.dry_run) mergeLeads(u, g[0].id, g.slice(1).map(l => l.id));
      }
      return res;
    }
    const STAGE_RANK = st => ({ funded: 9, kyc: 8, registered: 7, qualified: 6, contacted: 5, attempting: 4, new: 3, lost: 2, invalid: 1 }[st] || 0);
    function mergeLeads(u, keepId, ids) {
      need(u, isMgr, "Only sales managers can merge leads.");
      const keep = store.get("leads", keepId); if (!keep) throw new CrmError("Lead not found.", 404);
      const others = arr(ids).filter(id => id !== keepId).map(id => store.get("leads", id)).filter(Boolean);
      if (!others.length) throw new CrmError("Choose at least one other lead to merge.");
      const minIso = (a, b) => (!a ? b : !b ? a : a < b ? a : b), maxIso = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
      for (const o of others) {
        ["activities", "tasks", "messages", "jobs", "notifications", "deposits", "files", "reviews", "callevents", "bonuses", "clients", "accounts", "payments"].forEach(c => store.all(c).filter(x => x.lead_id === o.id).forEach(x => { x.lead_id = keep.id; store.put(c, x); }));
        if (!keep.client_id && o.client_id) keep.client_id = o.client_id;
        if (o.demo && o.demo.given_at && !(keep.demo && keep.demo.given_at)) keep.demo = o.demo;
        if (o.bonus_status && !keep.bonus_status) keep.bonus_status = o.bonus_status;
        ["email", "city", "area", "language", "interest", "account_id", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "fbclid", "ref_code"].forEach(k => { if (!keep[k] && o[k]) keep[k] = o[k]; });
        keep.profile = Object.assign({}, o.profile || {}, keep.profile || {});
        keep.checklist = Object.assign({}, o.checklist || {}, keep.checklist || {});
        keep.reached = keep.reached || {}; Object.keys(o.reached || {}).forEach(k => { keep.reached[k] = minIso(keep.reached[k], o.reached[k]); });
        keep.attempts = (keep.attempts || 0) + (o.attempts || 0); keep.connected_calls = (keep.connected_calls || 0) + (o.connected_calls || 0);
        keep.first_contact_at = minIso(keep.first_contact_at, o.first_contact_at); keep.first_connected_at = minIso(keep.first_connected_at, o.first_connected_at);
        keep.last_inbound_at = maxIso(keep.last_inbound_at, o.last_inbound_at); keep.last_call_at = maxIso(keep.last_call_at, o.last_call_at); keep.last_activity_at = maxIso(keep.last_activity_at, o.last_activity_at);
        keep.created_at = minIso(keep.created_at, o.created_at);
        if (STAGE_RANK(o.stage) > STAGE_RANK(keep.stage)) { keep.stage = o.stage; keep.stage_at = o.stage_at; keep.lost_reason = o.lost_reason; if (o.funded_at) { keep.funded_at = o.funded_at; keep.deposit_amount = o.deposit_amount; } }
        keep.dnc = keep.dnc || o.dnc; keep.tags = [...new Set(arr(keep.tags).concat(arr(o.tags)))];
        keep.unsubscribed = { email: !!((keep.unsubscribed || {}).email || (o.unsubscribed || {}).email), whatsapp: !!((keep.unsubscribed || {}).whatsapp || (o.unsubscribed || {}).whatsapp) };
        keep.deposit_pending = !!(keep.deposit_pending || o.deposit_pending);
        store.all("leads").filter(x => x.duplicate_of === o.id).forEach(x => { x.duplicate_of = x.id === keep.id ? null : keep.id; store.put("leads", x); });
        store.remove("leads", o.id);
      }
      if (keep.duplicate_of && others.some(o => o.id === keep.duplicate_of)) keep.duplicate_of = null;
      store.all("tasks").filter(t => t.lead_id === keep.id && !t.done_at).forEach(t => { t.owner_id = keep.owner_id; store.put("tasks", t); });
      keep.next_follow_up_at = nextDue(keep.id);
      activity(keep, u, "merge", { merged: others.map(o => o.reference), names: others.map(o => o.first_name + " " + o.last_name) });
      saveLead(keep);
      return clone(keep);
    }

    const recycleOk = (l, st) => l.stage === "lost" && arr(st.recycle.reasons).map(lc).includes(lc(l.lost_reason)) && (l.recycled || 0) < (st.recycle.max || 1) && !l.dnc;
    function listRecycle(u) {
      need(u, isMgr);
      const st = settings(), now = nowMs();
      return { settings: st.recycle, rows: store.all("leads").filter(l => recycleOk(l, st)).map(l => Object.assign(brief(l), { lost_reason: l.lost_reason, lost_days: Math.floor((now - Date.parse(stageSince(l))) / 864e5), owner_name: userName(l.owner_id), recycled: l.recycled || 0, connected_calls: l.connected_calls })).filter(r => r.lost_days >= 0).sort((a, b) => b.lost_days - a.lost_days).slice(0, 500) };
    }
    function recycleOne(l, by, why) {
      const prev = l.owner_id, p = pickOwner(l, prev ? [prev] : []);
      const from = setStage(l, by, l.connected_calls ? "contacted" : "new", { note: why });
      l.recycled = (l.recycled || 0) + 1; l.lost_reason = ""; l.tags = [...new Set(arr(l.tags).concat(["Recycled"]))];
      setOwner(l, p.owner, by, `${why}${prev ? " (was " + userName(prev) + ")" : ""}`);
      saveLead(l); if (from !== false) fire("stage_changed", l, { from, to: l.stage }); if (l.owner_id) fire("lead_assigned", l);
      return !!p.owner;
    }
    function recycleLeads(u, ids) {
      need(u, isMgr, "Only sales managers can recycle leads.");
      let n = 0; arr(ids).forEach(id => { const l = store.get("leads", id); if (l && l.stage === "lost") { recycleOne(l, u, "Recycled by " + u.name); n++; } });
      return { recycled: n };
    }
    let lastRecycleRun = 0;
    function hygieneTick() {
      const st = settings(), now = nowMs(); let reassigned = 0, recycled = 0;
      const sla = st.sla_reassign || {};
      if (sla.enabled) {
        store.all("leads").filter(l => l.stage === "new" && !l.attempts && l.owner_id && (l.sla_reassigns || 0) < (sla.max || 2) && now - Date.parse(l.assigned_at || l.created_at) >= (sla.minutes || 30) * 60000).forEach(l => {
          const prev = l.owner_id, p = pickOwner(l, arr(l.sla_prev).concat([prev]), true);
          if (!p.owner) { if (!l.sla_alerted) { l.sla_alerted = true; store.put("leads", l); store.all("users").filter(x => x.active !== false && (x.role === "manager" || x.role === "admin")).forEach(x => notify(x.id, `⏱ ${l.first_name} ${l.last_name} not called in ${sla.minutes} min and nobody else is online to take it`, l.id, "warn")); } return; }
          l.sla_prev = arr(l.sla_prev).concat([prev]); l.sla_reassigns = (l.sla_reassigns || 0) + 1;
          setOwner(l, p.owner, SYSTEM, `Not called within ${sla.minutes} min by ${userName(prev)}`);
          notify(prev, `${l.first_name} ${l.last_name} moved to ${p.owner.name}: not called within ${sla.minutes} minutes`, l.id, "warn");
          saveLead(l); fire("lead_assigned", l); reassigned++;
        });
      }
      if (st.recycle && st.recycle.enabled && now - lastRecycleRun > 3600e3) {
        lastRecycleRun = now;
        store.all("leads").filter(l => recycleOk(l, st) && now - Date.parse(stageSince(l)) >= st.recycle.days * 864e5).slice(0, 200).forEach(l => { recycleOne(l, SYSTEM, `Recycled automatically after ${st.recycle.days} days lost`); recycled++; });
      }
      return { reassigned, recycled };
    }

    /* =====================================================================
       SALES: WhatsApp / email inbox
       ===================================================================== */
    const unreadLead = l => !!(l.last_inbound_at && (!l.inbox_seen_at || l.last_inbound_at > l.inbox_seen_at));
    const windowOpen = l => !!(l.last_inbound_at && nowMs() - Date.parse(l.last_inbound_at) < 24 * 3600e3);
    function listConversations(u, f = {}) {
      const byLead = new Map();
      store.all("messages").forEach(m => { const x = byLead.get(m.lead_id); if (!x) byLead.set(m.lead_id, { last: m, n: 1, inbound: m.direction === "in" ? 1 : 0 }); else { x.n++; if (m.direction === "in") x.inbound++; if (m.created_at > x.last.created_at) x.last = m; } });
      const q = lc(f.q);
      let rows = [];
      byLead.forEach((x, id) => {
        const l = store.get("leads", id); if (!l || !canSee(u, l)) return;
        if (u.role === "agent" && l.owner_id !== u.id) return;
        if (f.owner === "me" && l.owner_id !== u.id) return; if (f.owner && f.owner !== "me" && seesAll(u) && l.owner_id !== (f.owner === "none" ? null : f.owner)) return;
        const box = f.box || "replies";
        if (box === "unread" && !unreadLead(l)) return; if (box === "replies" && !x.inbound) return; if (box === "open" && !windowOpen(l)) return;
        if (q && ![l.first_name + " " + l.last_name, l.phone, l.email, l.reference].join(" ").toLowerCase().includes(q)) return;
        rows.push({ lead: Object.assign(brief(l), { owner_id: l.owner_id }), owner_name: userName(l.owner_id), count: x.n, inbound: x.inbound, unread: unreadLead(l), window_open: windowOpen(l), last: { direction: x.last.direction, channel: x.last.channel, body: String(x.last.body || "").slice(0, 120), status: x.last.status, created_at: x.last.created_at } });
      });
      rows.sort((a, b) => (b.unread - a.unread) || b.last.created_at.localeCompare(a.last.created_at));
      return rows.slice(0, 300);
    }
    function getConversation(u, leadId) {
      const l = leadFor(u, leadId);
      const msgs = store.all("messages").filter(m => m.lead_id === l.id).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(m => Object.assign({}, m, { user_name: m.direction === "in" ? "" : m.rule_id ? "Automation" : m.broadcast_id ? "Broadcast" : userName(m.user_id) }));
      if (unreadLead(l) && (l.owner_id === u.id || isMgr(u) || (!l.owner_id && seesAll(u)))) { l.inbox_seen_at = nowIso(); store.put("leads", l); }
      return { lead: Object.assign(brief(l), { email: l.email, owner_id: l.owner_id, dnc: l.dnc, unsubscribed: l.unsubscribed || {} }), owner: userName(l.owner_id), messages: msgs, window_open: windowOpen(l), can_reply: isSales(u) };
    }
    const inboxUnread = u => store.all("leads").filter(l => unreadLead(l) && (l.owner_id === u.id || (isMgr(u) && !l.owner_id))).length;
    function unsubscribeLead(leadId, channel, how) {
      const l = store.get("leads", leadId); if (!l || !["email", "whatsapp"].includes(channel)) return false;
      if ((l.unsubscribed || {})[channel]) return true;
      l.unsubscribed = Object.assign({}, l.unsubscribed, { [channel]: true });
      activity(l, SYSTEM, "edit", { fields: ["unsubscribed." + channel], changes: [{ field: "unsubscribed." + channel, from: "false", to: "true (" + clean(how, 60) + ")" }] });
      saveLead(l); return true;
    }
    function simulateInbound(u, leadId, text) { const l = leadFor(u, leadId); return recordInbound({ phone: digits(l.dial_code + l.phone), text: clean(text, 500) || "Hi, I have a question", provider_id: "sim-" + newId("") , channel: "whatsapp" }); }

    /* =====================================================================
       SALES: call quality reviews (QA scorecards)
       ===================================================================== */
    function listCallsForReview(u, f = {}) {
      need(u, isMgr, "Only sales managers review calls.");
      const to = f.to || localDay(nowIso()), from = f.from || localDay(new Date(nowMs() - 6 * 864e5).toISOString());
      const reviews = new Map(store.all("reviews").map(r => [r.activity_id, r]));
      let rows = store.all("activities").filter(a => a.type === "call" && a.data.connected && localDay(a.created_at) >= from && localDay(a.created_at) <= to);
      if (f.agent) rows = rows.filter(a => a.user_id === f.agent);
      if ((f.status || "unreviewed") === "unreviewed") rows = rows.filter(a => !reviews.has(a.id)); else if (f.status === "reviewed") rows = rows.filter(a => reviews.has(a.id));
      if (f.min_sec) rows = rows.filter(a => (a.data.duration_sec || 0) >= Number(f.min_sec));
      return { from, to, rows: rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200).map(a => ({ activity_id: a.id, at: a.created_at, agent_id: a.user_id, agent: userName(a.user_id), lead: brief(store.get("leads", a.lead_id)), outcome: a.data.outcome, duration_sec: a.data.duration_sec, notes: a.data.notes, qa: a.data.qa, recording_url: a.data.recording_url || "", review: reviews.get(a.id) || null })) };
    }
    function saveReview(u, p = {}) {
      need(u, isMgr, "Only sales managers review calls.");
      const a = store.get("activities", p.activity_id); if (!a || a.type !== "call") throw new CrmError("Call not found.", 404);
      const scores = {};
      for (const c of QA_CRITERIA) { const v = Number((p.scores || {})[c.id]); if (!(v >= 1 && v <= 5)) throw new CrmError("Score every line from 1 to 5.", 422, { ["scores." + c.id]: "1–5" }); scores[c.id] = Math.round(v); }
      const ok = p.compliance_ok !== false && p.compliance_ok !== "false";
      const total = ok ? Math.round((sum(Object.values(scores)) / (QA_CRITERIA.length * 5)) * 100) : 0;
      const cur = store.all("reviews").find(r => r.activity_id === a.id);
      const r = Object.assign(cur || { id: newId("R"), created_at: nowIso() }, { activity_id: a.id, lead_id: a.lead_id, agent_id: a.user_id, reviewer_id: u.id, scores, compliance_ok: ok, total, strengths: clean(p.strengths, 1000), improve: clean(p.improve, 1000), updated_at: nowIso(), acknowledged_at: cur ? cur.acknowledged_at : null });
      store.put("reviews", r);
      const l = store.get("leads", a.lead_id);
      if (a.user_id !== u.id) notify(a.user_id, `📋 Your call with ${l ? l.first_name + " " + l.last_name : "a client"} was reviewed: ${total}%${ok ? "" : " (compliance issue)"}`, null, "review");
      return Object.assign({}, r);
    }
    function listReviews(u, f = {}) {
      let rows = store.all("reviews");
      if (!isMgr(u)) rows = rows.filter(r => r.agent_id === u.id); else if (f.agent) rows = rows.filter(r => r.agent_id === f.agent);
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200).map(r => { const a = store.get("activities", r.activity_id) || { data: {} }; return Object.assign({}, r, { agent: userName(r.agent_id), reviewer: userName(r.reviewer_id), lead: brief(store.get("leads", r.lead_id)), call: { at: a.created_at, outcome: a.data.outcome, duration_sec: a.data.duration_sec, notes: a.data.notes, recording_url: a.data.recording_url || "" } }); });
    }
    function ackReview(u, id) { const r = store.get("reviews", id); if (!r || r.agent_id !== u.id) throw new CrmError("Review not found.", 404); r.acknowledged_at = nowIso(); store.put("reviews", r); return Object.assign({}, r); }

    /* =====================================================================
       SALES: attendance, breaks and the live team board
       ===================================================================== */
    function heartbeat(u) {
      if (!u || u.role === "system" || !store.get("users", u.id)) return;
      const key = attKey(u.id), now = nowIso(), a = store.get("attendance", key);
      if (!a) { store.put("attendance", { id: key, user_id: u.id, day: localDay(now), first_at: now, last_at: now, online_min: 0, breaks: [] }); return; }
      const gap = nowMs() - Date.parse(a.last_at);
      if (gap < 45000) return; // at most one write a minute
      if (gap <= 5 * 60000) a.online_min = Math.round((a.online_min + gap / 60000) * 10) / 10;
      a.last_at = now; store.put("attendance", a);
    }
    function attFor(uid) { const key = attKey(uid); return store.get("attendance", key) || { id: key, user_id: uid, day: localDay(nowIso()), first_at: nowIso(), last_at: nowIso(), online_min: 0, breaks: [] }; }
    function setBreak(u, reason) {
      const a = attFor(u.id), open = arr(a.breaks).find(b => !b.end);
      if (reason) { if (open) throw new CrmError("You're already on a break."); a.breaks = arr(a.breaks).concat([{ start: nowIso(), reason: clean(reason, 40) }]); }
      else { if (!open) return myStatus(u); open.end = nowIso(); }
      store.put("attendance", a); return myStatus(u);
    }
    function myStatus(u) { const a = store.get("attendance", attKey(u.id)), open = a && arr(a.breaks).find(b => !b.end); return { on_break: !!open, break_reason: open ? open.reason : "", break_since: open ? open.start : null }; }
    const breakMin = (a, endIso) => Math.round(sum(arr(a.breaks).map(b => (Date.parse(b.end || endIso || a.last_at) - Date.parse(b.start)) / 60000).filter(x => x > 0)));
    function liveBoard(u) {
      need(u, isMgr);
      const today = localDay(nowIso()), now = nowIso();
      const calls = store.all("activities").filter(a => a.type === "call" && localDay(a.created_at) === today);
      const open = store.all("leads").filter(l => OPEN.has(l.stage));
      const tasks = store.all("tasks").filter(t => !t.done_at && t.due_at < now);
      return store.all("users").filter(x => x.active !== false && isSalesRole(x.role)).map(x => {
        const a = store.get("attendance", attKey(x.id)), br = a && arr(a.breaks).find(b => !b.end), mine = calls.filter(c => c.user_id === x.id);
        const online = a && nowMs() - Date.parse(a.last_at) < 5 * 60000;
        const last = mine.sort((p, q) => q.created_at.localeCompare(p.created_at))[0];
        return { id: x.id, name: x.name, role: x.role, team: x.team || "", status: br ? "break" : online ? "online" : "offline", break_reason: br ? br.reason : "", since: br ? br.start : a ? (online ? a.first_at : a.last_at) : null,
          first_at: a ? a.first_at : null, online_min: a ? Math.round(a.online_min) : 0, break_min: a ? breakMin(a, now) : 0, calls: mine.length, connected: mine.filter(c => c.data.connected).length, talk_min: Math.round(sum(mine.map(c => c.data.duration_sec)) / 60),
          last_call_at: last ? last.created_at : null, open_leads: open.filter(l => l.owner_id === x.id).length, waiting_new: open.filter(l => l.owner_id === x.id && !l.attempts).length, overdue: tasks.filter(t => t.owner_id === x.id).length };
      }).sort((a, b) => ({ online: 0, break: 1, offline: 2 }[a.status] - { online: 0, break: 1, offline: 2 }[b.status]) || b.calls - a.calls);
    }

    /* =====================================================================
       SALES: phone system (click-to-call, recordings, missed calls)
       ===================================================================== */
    function dialInfo(u, leadId) {
      const l = leadFor(u, leadId, true);
      if (l.dnc) throw new CrmError("This client is marked Do not contact.", 403);
      const me = store.get("users", u.id) || {};
      return { lead_id: l.id, number: "+" + digits(l.dial_code + l.phone), extension: me.extension || "" };
    }
    function recordCallEvent(p = {}) {
      const direction = p.direction === "in" ? "in" : "out", phone = digits(p.phone || (direction === "in" ? p.from : p.to)), ext = clean(p.extension || p.agent_ext, 20);
      if (phone.length < 6) throw new CrmError("Missing phone number.");
      const at = p.started_at && !isNaN(Date.parse(p.started_at)) ? new Date(Date.parse(p.started_at)).toISOString() : nowIso();
      const rec = /^https?:\/\//i.test(String(p.recording_url || "")) ? clean(p.recording_url, 600) : "";
      const status = clean(p.status, 20).toLowerCase() || "answered", dur = Math.max(0, Math.min(36000, Number(p.duration_sec) || 0));
      const agent = ext ? store.all("users").find(x => x.extension && x.extension === ext) : null;
      let l = store.all("leads").filter(x => x.phone_key === phone.slice(-9)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const callId = clean(p.call_id, 120);
      let ev = callId ? store.all("callevents").find(e => e.call_id === callId) : null;
      if (ev) { if (rec) ev.recording_url = rec; if (dur) ev.duration_sec = dur; ev.status = status; store.put("callevents", ev); if (ev.matched_activity_id) { const act = store.get("activities", ev.matched_activity_id); if (act) { act.data.recording_url = ev.recording_url; act.data.pbx_duration_sec = ev.duration_sec; store.put("activities", act); } } return { ok: true, updated: true, lead_id: ev.lead_id }; }
      if (!l && direction === "in") l = createLead(SYSTEM, { first_name: "Caller", last_name: phone.slice(-4), dial_code: "+", phone, country: "Unknown", form: "phone", utm: { utm_source: "phone" } }, { requireEmail: false, source: "phone" });
      ev = { id: newId("E"), call_id: callId, direction, phone, extension: ext, agent_id: agent ? agent.id : null, lead_id: l ? l.id : null, status, duration_sec: dur, recording_url: rec, at, matched_activity_id: null, created_at: nowIso() };
      if (l && direction === "in" && l.ni && !ev.duplicate) comeBack(l, "Called us"); // an incoming call from a Not interested lead
      if (l && direction === "out" && agent) {
        const act = store.all("activities").filter(a => a.type === "call" && a.lead_id === l.id && a.user_id === agent.id && !a.data.call_id && Math.abs(Date.parse(a.created_at) - Date.parse(at)) < 3 * 3600e3).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        if (act) linkCall(act, ev);
      }
      if (l && direction === "in") {
        const missed = /miss|no.?answer|busy|abandon|fail/.test(status);
        activity(l, agent || SYSTEM, "pbx", { direction: "in", status: missed ? "missed" : "answered", duration_sec: dur, recording_url: rec, call_id: callId }, at);
        if (missed) { l.last_missed_call_at = at; notify(l.owner_id, `📞 Missed call from ${l.first_name} ${l.last_name}`, l.id, "call"); if (l.owner_id && OPEN.has(l.stage)) createTaskFor(l, SYSTEM, { type: "call", title: "Call back: missed incoming call", due_at: nowIso(), auto: true }); }
        saveLead(l);
      }
      store.put("callevents", ev);
      return { ok: true, lead_id: l ? l.id : null, matched: !!ev.matched_activity_id };
    }
    function linkCall(act, ev) {
      act.data.call_id = ev.call_id || ev.id; act.data.recording_url = ev.recording_url; act.data.pbx_duration_sec = ev.duration_sec;
      if (!act.data.duration_sec && ev.duration_sec) act.data.duration_sec = ev.duration_sec;
      store.put("activities", act); ev.matched_activity_id = act.id;
    }
    function attachCallEvent(act, l, u) {
      const ev = store.all("callevents").filter(e => e.lead_id === l.id && e.agent_id === u.id && e.direction === "out" && !e.matched_activity_id && Math.abs(Date.parse(e.at) - Date.parse(act.created_at)) < 3 * 3600e3).sort((a, b) => b.at.localeCompare(a.at))[0];
      if (ev) { linkCall(act, ev); store.put("callevents", ev); }
    }

    /* =====================================================================
       MARKETING: campaigns and ad spend
       ===================================================================== */
    const CAMPAIGN_STATUS = ["planned", "active", "paused", "ended"];
    const dayOk = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
    const campCrud = crud("campaigns", isMkt, o => {
      if (!clean(o.name)) throw new CrmError("Name the campaign.", 422, { name: "Required" });
      o.name = clean(o.name, 100); o.channel = clean(o.channel, 40) || "Other"; o.utm_source = lc(o.utm_source).replace(/\s+/g, "-"); o.utm_medium = lc(o.utm_medium); o.utm_campaign = clean(o.utm_campaign, 120).replace(/\s+/g, "-");
      if (!o.utm_campaign) throw new CrmError("Set the utm_campaign value used in the ad links.", 422, { utm_campaign: "Required" });
      if (store.all("campaigns").some(c => c.id !== o.id && lc(c.utm_campaign) === lc(o.utm_campaign) && (c.utm_source || "") === (o.utm_source || ""))) throw new CrmError("Another campaign already uses this source and utm_campaign.", 422, { utm_campaign: "Already used" });
      o.budget = Math.max(0, Number(o.budget) || 0); o.start_date = dayOk(o.start_date) ? o.start_date : ""; o.end_date = dayOk(o.end_date) ? o.end_date : "";
      o.status = CAMPAIGN_STATUS.includes(o.status) ? o.status : "active"; o.landing_url = clean(o.landing_url, 300); o.notes = clean(o.notes, 1000);
      o.target_cpl = Math.max(0, Number(o.target_cpl) || 0); o.target_cpa = Math.max(0, Number(o.target_cpa) || 0);
      return o;
    });
    function deleteCampaign(u, id) { need(u, isMktMgr, "Only marketing managers can delete campaigns."); store.all("spend").filter(s => s.campaign_id === id).forEach(s => store.remove("spend", s.id)); store.remove("campaigns", id); return { ok: true }; }
    function campaignMatcher() {
      const idx = new Map(); store.all("campaigns").forEach(c => { const k = lc(c.utm_campaign); if (!idx.has(k)) idx.set(k, []); idx.get(k).push(c); });
      return l => { const list = idx.get(lc(l.utm_campaign)); if (!list) return null; return list.find(c => c.utm_source && c.utm_source === (l.utm_source || "")) || list.find(c => !c.utm_source) || null; };
    }
    function addSpend(u, p = {}) {
      need(u, isMkt);
      const c = store.get("campaigns", p.campaign_id); if (!c) throw new CrmError("Choose a campaign.", 422, { campaign_id: "Required" });
      if (!dayOk(p.date)) throw new CrmError("Choose the date.", 422, { date: "Required" });
      const amount = Number(p.amount); if (!(amount >= 0)) throw new CrmError("Enter the amount spent.", 422, { amount: "Required" });
      const cur = store.all("spend").find(s => s.campaign_id === c.id && s.date === p.date);
      const s = Object.assign(cur || { id: newId("S"), created_at: nowIso() }, { campaign_id: c.id, date: p.date, amount: Math.round(amount * 100) / 100, note: clean(p.note, 200), created_by: u.id, updated_at: nowIso() });
      store.put("spend", s); return Object.assign({}, s);
    }
    function importSpend(u, rows) {
      need(u, isMkt);
      const camps = store.all("campaigns"), res = { saved: 0, failed: [] };
      arr(rows).slice(0, 5000).forEach((r, i) => {
        const key = lc(r.campaign); const c = camps.find(x => lc(x.name) === key || lc(x.utm_campaign) === key);
        let d = String(r.date || "").trim(); if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(d)) { const [a, b, y] = d.split("/"); d = `${y}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`; }
        if (!c) return res.failed.push({ row: i + 2, error: `No campaign named "${clean(r.campaign, 60)}"` });
        try { addSpend(u, { campaign_id: c.id, date: d, amount: String(r.amount).replace(/[^\d.]/g, "") }); res.saved++; } catch (e) { res.failed.push({ row: i + 2, error: e.message }); }
      });
      return res;
    }
    function deleteSpend(u, id) { need(u, isMkt); store.remove("spend", id); return { ok: true }; }
    function listSpend(u, campaignId) { need(u, x => isMkt(x) || isMgr(x)); return store.all("spend").filter(s => !campaignId || s.campaign_id === campaignId).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 1000); }
    function campaignStats(s) {
      const match = campaignMatcher(), spend = store.all("spend").filter(x => x.date >= s.f.from && x.date <= s.f.to);
      const mk = (key, list, sp, extra) => {
        const m = metricsFor(list), inv = list.filter(l => l.stage === "invalid").length, spent = sum(sp.map(x => x.amount));
        return Object.assign({ key, spend: spent, cpl: m.leads ? Math.round((spent / m.leads) * 100) / 100 : null, cost_per_registered: m.registered ? Math.round(spent / m.registered) : null, cost_per_ftd: m.funded ? Math.round(spent / m.funded) : null, roas: spent ? Math.round((m.ftd_amount / spent) * 100) / 100 : null, invalid_pct: pct(inv, m.leads), connected_pct: pct(m.connected, m.leads), qualified_pct: pct(m.qualified, m.leads) }, m, extra || {});
      };
      const rows = store.all("campaigns").map(c => mk(c.name, s.cohort.filter(l => { const x = match(l); return x && x.id === c.id; }), spend.filter(x => x.campaign_id === c.id), { id: c.id, channel: c.channel, status: c.status, utm_source: c.utm_source, utm_campaign: c.utm_campaign, budget: c.budget, target_cpl: c.target_cpl, target_cpa: c.target_cpa, start_date: c.start_date, end_date: c.end_date, landing_url: c.landing_url }));
      const untracked = [...groupBy(s.cohort.filter(l => !match(l)), l => (l.utm_source || "direct") + " / " + (l.utm_campaign || "(none)"))].map(([k, list]) => mk(k, list, [], { utm_source: list[0].utm_source || "", utm_campaign: list[0].utm_campaign || "" })).sort((a, b) => b.leads - a.leads);
      const all = mk("Total", s.cohort, spend);
      const byChannel = [...groupBy(rows, r => r.channel)].map(([k, list]) => ({ key: k, spend: sum(list.map(r => r.spend)), leads: sum(list.map(r => r.leads)), funded: sum(list.map(r => r.funded)), ftd_amount: sum(list.map(r => r.ftd_amount)) })).map(x => Object.assign(x, { cpl: x.leads ? Math.round(x.spend / x.leads * 100) / 100 : null, cost_per_ftd: x.funded ? Math.round(x.spend / x.funded) : null })).sort((a, b) => b.spend - a.spend);
      const daily = days(s.f).map(d => ({ d, spend: sum(spend.filter(x => x.date === d).map(x => x.amount)), leads: s.cohort.filter(l => localDay(l.created_at) === d).length }));
      return { range: s.f, rows: rows.sort((a, b) => b.spend - a.spend || b.leads - a.leads), untracked, total: all, by_channel: byChannel, daily };
    }

    /* =====================================================================
       MARKETING: broadcasts (bulk WhatsApp / email to a segment)
       ===================================================================== */
    function normSegment(g = {}) {
      return { stages: listOf(g.stages), countries: listOf(g.countries), cities: listOf(g.cities), sources: listOf(g.sources).map(x => x.toLowerCase()), campaigns: listOf(g.campaigns), temperatures: listOf(g.temperatures), interests: listOf(g.interests), created_from: dayOk(g.created_from) ? g.created_from : "", created_to: dayOk(g.created_to) ? g.created_to : "", inactive_days: Math.max(0, Number(g.inactive_days) || 0), never_funded: g.never_funded !== false, journey: ["demo_not_traded", "demo_any", "bonus_expired", "bonus_active", "no_demo"].includes(g.journey) ? g.journey : "" };
    }
    function segmentLeads(g, channel, skipCap) {
      g = normSegment(g);
      const st = settings(), capMs = (st.broadcast_cap_days || 0) * 864e5, now = nowMs();
      const recent = new Set(capMs && !skipCap ? store.all("messages").filter(m => m.broadcast_id && now - Date.parse(m.created_at) < capMs).map(m => m.lead_id) : []);
      const has = (list, v) => !list.length || list.map(lc).includes(lc(v));
      const ex = { dnc: 0, unsubscribed: 0, no_address: 0, recently_messaged: 0 };
      const out = [];
      for (const l of store.all("leads")) {
        if (l.stage === "invalid") continue;
        if (g.stages.length ? !g.stages.includes(l.stage) : (g.never_funded && l.stage === "funded")) continue;
        if (!has(g.countries, l.country) || !has(g.cities, l.city) || !has(g.sources, l.utm_source || "direct") || !has(g.campaigns, l.utm_campaign) || !has(g.temperatures, l.temperature) || !has(g.interests, l.interest)) continue;
        if (g.created_from && localDay(l.created_at) < g.created_from) continue; if (g.created_to && localDay(l.created_at) > g.created_to) continue;
        if (g.inactive_days && now - Date.parse(l.last_activity_at || l.created_at) < g.inactive_days * 864e5) continue;
        if (g.journey) { const d = l.demo || {}, bs = l.bonus_status || ""; const ok = { demo_not_traded: d.given_at && !d.first_trade_at, demo_any: !!d.given_at, no_demo: !d.given_at, bonus_expired: ["expired", "used_up"].includes(bs), bonus_active: ["credited", "traded"].includes(bs) }[g.journey]; if (!ok) continue; }
        if (l.dnc) { ex.dnc++; continue; }
        if ((l.unsubscribed || {})[channel]) { ex.unsubscribed++; continue; }
        if (channel === "email" ? !EMAIL_RE.test(l.email || "") : digits(l.dial_code + l.phone).length < 7) { ex.no_address++; continue; }
        if (recent.has(l.id)) { ex.recently_messaged++; continue; }
        out.push(l);
      }
      return { leads: out, excluded: ex };
    }
    function previewSegment(u, g, channel) {
      need(u, isMkt);
      const r = segmentLeads(g, channel === "email" ? "email" : "whatsapp");
      return { count: r.leads.length, excluded: r.excluded, sample: r.leads.slice(0, 8).map(l => Object.assign(brief(l), { email: l.email, source: l.utm_source || "direct" })), by_stage: [...groupBy(r.leads, l => l.stage)].map(([k, v]) => ({ k, n: v.length })) };
    }
    function bcastCheck(b) {
      const t = store.get("templates", b.template_id);
      if (!t || t.channel !== b.channel) throw new CrmError("Choose a " + (b.channel === "email" ? "email" : "WhatsApp") + " template.", 422, { template_id: "Required" });
      if (b.channel === "whatsapp" && !t.wa_template_name) throw new CrmError("WhatsApp broadcasts need a Meta-approved template. Add its approved name to the template first.", 422, { template_id: "Needs approved Meta template" });
      return t;
    }
    function saveBroadcast(u, p = {}) {
      need(u, isMkt);
      const cur = p.id ? store.get("broadcasts", p.id) : null;
      if (cur && !["draft", "pending_approval"].includes(cur.status)) throw new CrmError("This broadcast has started and can't be edited. Duplicate it instead.");
      const b = Object.assign({}, cur || { id: newId("B"), created_by: u.id, created_at: nowIso(), status: "draft" });
      b.name = clean(p.name, 100); if (!b.name) throw new CrmError("Name the broadcast.", 422, { name: "Required" });
      b.channel = p.channel === "email" ? "email" : "whatsapp"; b.template_id = p.template_id || ""; b.segment = normSegment(p.segment || {}); b.note = clean(p.note, 500);
      b.scheduled_at = p.scheduled_at && !isNaN(Date.parse(p.scheduled_at)) ? new Date(Date.parse(p.scheduled_at)).toISOString() : null;
      if (cur && cur.status === "pending_approval") b.status = "draft";
      b.updated_at = nowIso(); store.put("broadcasts", b); return Object.assign({}, b);
    }
    function submitBroadcast(u, id) {
      need(u, isMkt);
      const b = store.get("broadcasts", id); if (!b) throw new CrmError("Broadcast not found.", 404);
      if (b.status !== "draft") throw new CrmError("Only drafts can be sent.");
      bcastCheck(b);
      const n = segmentLeads(b.segment, b.channel).leads.length; if (!n) throw new CrmError("No clients match this audience.");
      b.estimated = n; b.submitted_by = u.id; b.submitted_at = nowIso(); b.reject_reason = "";
      if (settings().broadcast_approval && !isMktMgr(u)) {
        b.status = "pending_approval"; store.put("broadcasts", b);
        store.all("users").filter(x => x.active !== false && (x.role === "marketing_manager" || x.role === "admin")).forEach(x => notify(x.id, `📣 Broadcast to approve: "${b.name}" (${n} clients by ${b.channel})`, null, "broadcast"));
      } else { b.status = "scheduled"; b.approved_by = u.id; b.approved_at = nowIso(); if (!b.scheduled_at) b.scheduled_at = nowIso(); store.put("broadcasts", b); }
      return Object.assign({}, b);
    }
    function approveBroadcast(u, id, approve, reason) {
      need(u, isMktMgr, "Only marketing managers approve broadcasts.");
      const b = store.get("broadcasts", id); if (!b || b.status !== "pending_approval") throw new CrmError("Nothing to approve.");
      if (approve) { bcastCheck(b); b.status = "scheduled"; b.approved_by = u.id; b.approved_at = nowIso(); if (!b.scheduled_at || Date.parse(b.scheduled_at) < nowMs()) b.scheduled_at = nowIso(); notify(b.created_by, `✅ Broadcast "${b.name}" approved`, null, "broadcast"); }
      else { const why = clean(reason, 300); if (!why) throw new CrmError("Say what needs changing.", 422, { reason: "Required" }); b.status = "draft"; b.reject_reason = why; notify(b.created_by, `Broadcast "${b.name}" sent back: ${why}`, null, "broadcast"); }
      store.put("broadcasts", b); return Object.assign({}, b);
    }
    function cancelBroadcast(u, id) {
      need(u, isMkt); const b = store.get("broadcasts", id); if (!b) throw new CrmError("Broadcast not found.", 404);
      if (!isMktMgr(u) && b.created_by !== u.id) throw new CrmError("Only the creator or a marketing manager can stop it.", 403);
      if (["done", "cancelled"].includes(b.status)) return Object.assign({}, b);
      if (b.status === "draft") { store.remove("broadcasts", id); return { deleted: true }; }
      b.status = "cancelled"; b.cancelled_by = u.id; b.done_at = nowIso(); store.put("broadcasts", b); return Object.assign({}, b);
    }
    function runBroadcasts() {
      const now = nowMs(), st = settings(); let sent = 0;
      for (const b of store.all("broadcasts")) {
        if (b.status === "scheduled" && Date.parse(b.scheduled_at || 0) <= now) {
          const seg = segmentLeads(b.segment, b.channel); b.lead_ids = seg.leads.map(l => l.id); b.total = b.lead_ids.length; b.excluded = seg.excluded;
          b.cursor = 0; b.sent_count = 0; b.skipped = 0; b.status = "sending"; b.started_at = nowIso(); b.last_batch_at = new Date(now - 60000).toISOString(); store.put("broadcasts", b);
        }
        if (b.status !== "sending" || inQuiet(now)) continue;
        const t = store.get("templates", b.template_id); if (!t) { b.status = "cancelled"; b.error = "Template deleted"; store.put("broadcasts", b); continue; }
        const rate = Number(st.broadcast_rate_per_min) || 0, allow = rate ? Math.min(500, Math.floor(((now - Date.parse(b.last_batch_at)) / 60000) * rate)) : 500;
        if (allow < 1) continue;
        let n = 0;
        while (n < allow && b.cursor < b.lead_ids.length) {
          const l = store.get("leads", b.lead_ids[b.cursor++]); n++;
          if (!l || l.dnc || (l.unsubscribed || {})[b.channel]) { b.skipped++; continue; }
          queueMessage(l, { id: "system", name: "Broadcast" }, t, { broadcast_id: b.id }); b.sent_count++; sent++; saveLead(l);
        }
        b.last_batch_at = new Date(now).toISOString();
        if (b.cursor >= b.lead_ids.length) { b.status = "done"; b.done_at = nowIso(); }
        store.put("broadcasts", b);
      }
      return { sent };
    }
    function broadcastStats(list) {
      const ids = new Set(list.map(b => b.id)), msgs = store.all("messages").filter(m => m.broadcast_id && ids.has(m.broadcast_id));
      const inbound = new Map(); store.all("messages").filter(m => m.direction === "in").forEach(m => { if (!inbound.has(m.lead_id)) inbound.set(m.lead_id, []); inbound.get(m.lead_id).push(m.created_at); });
      return list.map(b => {
        const m = msgs.filter(x => x.broadcast_id === b.id), first = new Map(); m.forEach(x => { if (!first.has(x.lead_id) || x.created_at < first.get(x.lead_id)) first.set(x.lead_id, x.created_at); });
        let replies = 0, registered = 0, funded = 0, unsub = 0;
        first.forEach((at, lid) => {
          const t0 = Date.parse(at), l = store.get("leads", lid); if (arr(inbound.get(lid)).some(x => Date.parse(x) > t0 && Date.parse(x) - t0 < 72 * 3600e3)) replies++;
          if (!l) return; const after = iso => iso && Date.parse(iso) > t0 && Date.parse(iso) - t0 < 14 * 864e5;
          if (after(l.reached && l.reached.registered)) registered++; if (after(l.funded_at)) funded++; if ((l.unsubscribed || {})[b.channel]) unsub++;
        });
        const t = store.get("templates", b.template_id);
        return Object.assign({}, b, { lead_ids: undefined, template_name: t ? t.name : "(deleted)", created_by_name: userName(b.created_by), approved_by_name: b.approved_by ? userName(b.approved_by) : "",
          stats: { queued: m.length, sent: m.filter(x => ["sent", "simulated", "delivered", "read"].includes(x.status)).length, delivered: m.filter(x => ["delivered", "read"].includes(x.status)).length, read: m.filter(x => x.status === "read").length, failed: m.filter(x => ["failed", "blocked", "skipped"].includes(x.status)).length, replies, registered, funded, unsubscribed: unsub } });
      });
    }
    function listBroadcasts(u) { need(u, x => isMkt(x) || canComm(x)); return broadcastStats(store.all("broadcasts").sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200)); }
    function getBroadcast(u, id) { need(u, x => isMkt(x) || canComm(x)); const b = store.get("broadcasts", id); if (!b) throw new CrmError("Broadcast not found.", 404); return broadcastStats([b])[0]; }

    /* =====================================================================
       Reports added for the split workspaces
       ===================================================================== */
    Object.assign(REPORTS, {
      deposits(u, s) {
        const { inR } = s, leadIds = s.leadIds;
        const all = store.all("deposits").filter(d => leadIds.has(d.lead_id) && (!s.f.agent || d.owner_id === s.f.agent));
        const ver = all.filter(d => d.status === "verified" && inR(d.deposited_at));
        const lead = d => store.get("leads", d.lead_id) || {};
        const grp = key => [...groupBy(ver, key)].map(([k, v]) => ({ k, n: v.length, amount: sum(v.map(d => d.amount)), avg: Math.round(sum(v.map(d => d.amount)) / v.length) })).sort((a, b) => b.amount - a.amount);
        const lag = ver.map(d => (Date.parse(d.deposited_at) - Date.parse(lead(d).created_at)) / 864e5).filter(x => x >= 0);
        const m = metricsFor(s.cohort);
        return { range: s.f, count: ver.length, amount: sum(ver.map(d => d.amount)), avg: ver.length ? Math.round(sum(ver.map(d => d.amount)) / ver.length) : 0,
          median_days: lag.length ? Math.round(median(lag) * 10) / 10 : null, avg_days: lag.length ? Math.round((sum(lag) / lag.length) * 10) / 10 : null, conversion: m.conversion, cohort_leads: m.leads, cohort_funded: m.funded,
          pending: all.filter(d => d.status === "pending").length, pending_amount: sum(all.filter(d => d.status === "pending").map(d => d.amount)), rejected: all.filter(d => d.status === "rejected" && inR(d.verified_at)).length,
          by_agent: grp(d => userName(d.owner_id)), by_team: grp(d => (store.get("users", d.owner_id) || {}).team || "No team"), by_source: grp(d => lead(d).utm_source || "direct"), by_campaign: grp(d => (lead(d).utm_source || "direct") + " / " + (lead(d).utm_campaign || "(none)")),
          by_country: grp(d => lead(d).country || "(unknown)"), by_city: grp(d => (lead(d).city || "(no city)") + ", " + (lead(d).country || "")).slice(0, 30), by_method: grp(d => d.method || "(not set)"),
          buckets: [["Under $250", 0, 250], ["$250–999", 250, 1000], ["$1k–4,999", 1000, 5000], ["$5k+", 5000, 1e12]].map(([k, a, b]) => ({ k, n: ver.filter(d => d.amount >= a && d.amount < b).length })),
          daily: days(s.f).map(d => { const v = ver.filter(x => localDay(x.deposited_at) === d); return { d, n: v.length, amount: sum(v.map(x => x.amount)) }; }),
          rows: ver.sort((a, b) => b.deposited_at.localeCompare(a.deposited_at)).slice(0, 200).map(depositRow) };
      },
      qa(u, s) {
        const rv = store.all("reviews").filter(r => s.inR(r.created_at) && (!s.f.agent || r.agent_id === s.f.agent));
        const crit = QA_CRITERIA.map(c => ({ k: c.id, label: c.label, avg: rv.length ? Math.round((sum(rv.map(r => r.scores[c.id])) / rv.length) * 10) / 10 : null }));
        const agents = [...groupBy(rv, r => r.agent_id)].map(([id, list]) => ({ id, name: userName(id), reviews: list.length, avg: Math.round(sum(list.map(r => r.total)) / list.length), compliance_fails: list.filter(r => !r.compliance_ok).length, weakest: QA_CRITERIA.map(c => [c.label, sum(list.map(r => r.scores[c.id])) / list.length]).sort((a, b) => a[1] - b[1])[0][0] })).sort((a, b) => b.avg - a.avg);
        return { range: s.f, count: rv.length, avg: rv.length ? Math.round(sum(rv.map(r => r.total)) / rv.length) : null, compliance_fails: rv.filter(r => !r.compliance_ok).length, criteria: crit, agents };
      },
      activity(u, s) {
        const att = store.all("attendance").filter(a => a.day >= s.f.from && a.day <= s.f.to && (!s.f.agent || a.user_id === s.f.agent) && (store.get("users", a.user_id) || {}).role !== "admin");
        const calls = store.all("activities").filter(a => a.type === "call" && s.inR(a.created_at) && (!s.f.agent || a.user_id === s.f.agent));
        const rows = att.map(a => {
          const c = calls.filter(x => x.user_id === a.user_id && localDay(x.created_at) === a.day), talk = sum(c.map(x => x.data.duration_sec)) / 60, br = breakMin(a), on = a.online_min || 0;
          return { day: a.day, user_id: a.user_id, name: userName(a.user_id), first_at: a.first_at, last_at: a.last_at, online_min: Math.round(on), break_min: br, calls: c.length, connected: c.filter(x => x.data.connected).length, talk_min: Math.round(talk), calls_per_hour: on >= 30 ? Math.round((c.length / (on / 60)) * 10) / 10 : null, talk_pct: on ? pct(Math.round(talk), Math.round(on)) : null, idle_min: Math.max(0, Math.round(on - talk - br)), breaks: arr(a.breaks).length };
        }).sort((a, b) => b.day.localeCompare(a.day) || a.name.localeCompare(b.name));
        const agents = [...groupBy(rows, r => r.user_id)].map(([id, list]) => { const on = sum(list.map(r => r.online_min)), talk = sum(list.map(r => r.talk_min)); return { id, name: userName(id), days: list.length, online_h: Math.round(on / 6) / 10, break_h: Math.round(sum(list.map(r => r.break_min)) / 6) / 10, calls: sum(list.map(r => r.calls)), talk_h: Math.round(talk / 6) / 10, calls_per_hour: on >= 30 ? Math.round((sum(list.map(r => r.calls)) / (on / 60)) * 10) / 10 : null, talk_pct: on ? pct(talk, on) : null, avg_start: list.length ? list.map(r => r.first_at).sort()[Math.floor(list.length / 2)] : null }; }).sort((a, b) => b.online_h - a.online_h);
        return { range: s.f, rows, agents };
      },
      campaigns(u, s) { need(u, x => isMkt(x) || isMgr(x)); return campaignStats(s); },
      quality(u, s) {
        const by = (key) => [...groupBy(s.cohort, key)].map(([k, list]) => { const n = list.length; return { key: k, leads: n, invalid_pct: pct(list.filter(l => l.stage === "invalid").length, n), duplicate_pct: pct(list.filter(l => l.duplicate_of).length, n), unreached_pct: pct(list.filter(l => l.attempts >= 3 && !l.connected_calls).length, n), connected_pct: pct(list.filter(l => l.first_connected_at).length, n), qualified_pct: pct(list.filter(l => l.reached && l.reached.qualified).length, n), funded_pct: pct(list.filter(l => l.reached && l.reached.funded).length, n), avg_score: n ? Math.round(sum(list.map(l => l.score)) / n) : 0, top_lost: ([...groupBy(list.filter(l => l.stage === "lost"), l => l.lost_reason)].sort((a, b) => b[1].length - a[1].length)[0] || [""])[0] }; }).sort((a, b) => b.leads - a.leads);
        return { range: s.f, sources: by(l => l.utm_source || "direct"), campaigns: by(l => (l.utm_source || "direct") + " / " + (l.utm_campaign || "(none)")).slice(0, 40), countries: by(l => l.country || "(unknown)").slice(0, 30) };
      },
      broadcasts(u, s) { need(u, x => isMkt(x) || canComm(x)); const list = broadcastStats(store.all("broadcasts").filter(b => s.inR(b.started_at || b.created_at))); return { range: s.f, rows: list, total: { sent: sum(list.map(b => b.stats.sent)), replies: sum(list.map(b => b.stats.replies)), registered: sum(list.map(b => b.stats.registered)), funded: sum(list.map(b => b.stats.funded)), unsubscribed: sum(list.map(b => b.stats.unsubscribed)) } }; },
    });

    /* ---------- daily MIS email text (the server sends it) ---------- */
    // System emails (verification, reset, staff digest) are edited as templates but sent directly, so links stay out of the message log
    function systemEmail(id, values = {}) {
      const t = store.get("templates", id), s = settings(), v = Object.assign({ company: s.company, first_name: "" }, values); if (!t) return null;
      let body = render(t.body, v); const need = SYSTEM_REQUIRED[id];
      if (need && !new RegExp("\\{\\{\\s*" + need + "\\s*\\}\\}").test(t.body)) body += "\n\n" + v[need]; // someone removed the link while editing: the client still gets it
      return { subject: render(t.subject, v), body, preheader: render(t.preheader, v), category: "transactional", audience: t.audience || "client", mono: id === "tpl_sys_digest" };
    }
    // The editor's preview: the template with sample values, for the layout in the server
    function previewTemplate(u, t = {}) {
      need(u, canComm);
      const s = settings(), v = { first_name: "Kwame", last_name: "Mensah", full_name: "Kwame Mensah", reference: "DEP-7K2QX9", interest: "ECN account", country: "Ghana", city: "Accra", agent_name: "Daniel Kariuki", agent_phone: "+971 50 555 0111", agent_email: "daniel@abselglobal.com", company: s.company, register_url: s.register_url, login_url: s.login_url, whatsapp_number: "+" + s.whatsapp_number, unsubscribe_url: (s.site_url || "") + "/unsubscribe", demo_login: "5001234", demo_server: "AbselGlobal-Demo", download_url: (portalCfg().platform_links || {}).windows || "", login: "44001", server: "AbselGlobal-Live", account_type: "STP", account: "44001", amount: "$500", method: "Bank wire", reason: "The photo of your ID is too blurry.", retry_url: (s.login_url || "") + "#deposit", verify_url: (s.site_url || "") + "/portal/#verify?t=SAMPLE", reset_url: (s.site_url || "") + "/portal/#reset?t=SAMPLE", bonus_expiry_date: "2026-12-31", two_factor_status: "on", digest: "New leads: 12   Calls: 80\nRegistered: 4   Verified FTDs: 2 ($1,500)", date: "2026-10-30", leads: "12", ftds: "2", code: "PARTNER1", link: (s.site_url || "") + "/?ib=PARTNER1", period: "October 2026" };
      return { subject: render(t.subject, v), body: render(t.body, v), preheader: render(t.preheader, v), category: t.category === "marketing" ? "marketing" : "transactional", audience: t.audience === "staff" ? "staff" : "client", unsubscribe_url: v.unsubscribe_url, mono: t.id === "tpl_sys_digest" };
    }
    function misSummary(day) {
      const f = { from: day, to: day }, adm = SYSTEM;
      const d = REPORTS.dashboard(adm, scope(adm, f)).kpis, ag = REPORTS.agents(adm, scope(adm, f)).rows, dep = REPORTS.deposits(adm, scope(adm, f));
      const lines = [`${settings().company} CRM: daily summary for ${day}`, "", `New leads: ${d.leads}   Calls: ${d.calls} (${d.connected_calls} connected, ${d.talk_hours} h talk)`, `Registered: ${d.registered_in_range}   Verified FTDs: ${d.funded_in_range} ($${Math.round(d.ftd_in_range).toLocaleString()})`, `Speed to lead (median): ${d.median_speed_min == null ? "–" : d.median_speed_min + " min"}   Within SLA: ${d.within_sla}%`, `Right now: ${d.uncontacted_now} never called · ${d.overdue_now} overdue follow-ups · ${d.unassigned_now} unassigned · ${dep.pending} deposits waiting for verification`, "", "Agents (calls / connected / FTD / amount):"];
      ag.filter(a => a.calls || a.funded).forEach(a => lines.push(`  ${a.name.padEnd(22)} ${String(a.calls).padStart(4)} ${String(a.connected).padStart(5)} ${String(a.funded).padStart(4)}  $${Math.round(a.ftd_amount).toLocaleString()}`));
      return { subject: `${settings().company} CRM · ${day}: ${d.leads} leads, ${d.funded_in_range} FTDs`, text: lines.join("\n"), leads: d.leads, ftds: d.funded_in_range };
    }

    /* =====================================================================
       SALES: optional journey — demo account and company-funded $100 account
       The goal stays a verified deposit of the client's own money (FTD).
       ===================================================================== */
    const bonusCfg = () => Object.assign({}, DEFAULT_SETTINGS.bonus, settings().bonus || {});
    const BONUS_LIVE = ["credited", "traded"];
    const BONUS_OPEN = ["requested", "credited", "traded"];
    const demoOf = l => l.demo || {};
    function setDemo(u, leadId, action, d = {}) {
      const l = leadFor(u, leadId, true), at = nowIso();
      if (!["give", "walkthrough", "traded", "active", "feedback", "undo"].includes(action)) throw new CrmError("Unknown demo step.");
      l.demo = Object.assign({}, l.demo); l.reached = l.reached || {};
      let label = "";
      if (action === "give") {
        if (!clean(d.login, 40)) throw new CrmError("Enter the demo login (account number).", 422, { login: "Required" });
        Object.assign(l.demo, { login: clean(d.login, 40), server: clean(d.server, 60), platform: clean(d.platform, 30) || "MT5", given_at: at, given_by: u.id });
        l.reached.demo = l.reached.demo || at; label = "Demo account given";
      } else {
        if (!l.demo.given_at) throw new CrmError("Give the demo account first.");
        if (action === "walkthrough") { l.demo.walkthrough_at = at; label = "Demo walkthrough done"; }
        if (action === "traded") { l.demo.first_trade_at = l.demo.first_trade_at || at; label = "First demo trade"; }
        if (action === "active") { l.demo.first_trade_at = l.demo.first_trade_at || at; l.demo.active_at = at; l.reached.demo_active = l.reached.demo_active || at; label = "Demo active (trading regularly)"; }
        if (action === "feedback") { l.demo.feedback = clean(d.feedback, 1000); label = "Demo feedback"; }
        if (action === "undo") { l.demo = {}; delete l.reached.demo; delete l.reached.demo_active; label = "Demo record cleared"; }
      }
      activity(l, u, "demo", { action, label, login: l.demo.login || "", feedback: action === "feedback" ? l.demo.feedback : "" });
      saveLead(l);
      if (action === "give") fire("demo_given", l);
      return clone(l);
    }

    // Each check: id, label, ok. The CRM refuses a request while any check fails.
    function bonusEligibility(u, leadId, ignoreId) {
      const l = leadFor(u, leadId), cfg = bonusCfg(), month = localDay(nowIso()).slice(0, 7);
      const same = store.all("leads").filter(x => x.id === l.id || (l.phone_key && l.phone_key.length >= 7 && x.phone_key === l.phone_key) || (l.email && x.email === l.email)).map(x => x.id);
      const prev = store.all("bonuses").filter(b => b.id !== ignoreId && same.includes(b.lead_id) && b.status !== "rejected" && b.status !== "cancelled");
      const issued = store.all("bonuses").filter(b => b.status !== "rejected" && b.status !== "cancelled" && localDay(b.created_at).slice(0, 7) === month).length;
      // KYC is what operations/compliance approved, never the lead's stage or a box a salesperson ticked (Dec 28)
      const xc = (l.client_id && store.get("clients", l.client_id)) || store.all("clients").find(z => z.lead_id === l.id), ka = (l.checklist || {}).kyc_approved, kaBy = ka && store.get("users", ka.by);
      const kycOk = xc ? (xc.kyc || {}).status === "approved" : !!(ka && kaBy && isKyc(kaBy));
      const checks = [
        { id: "enabled", label: "The $" + cfg.amount + " programme is switched on", ok: !!cfg.enabled },
        { id: "not_funded", label: "Client hasn't deposited yet (the $" + cfg.amount + " is for new clients)", ok: l.stage !== "funded" },
        { id: "kyc", label: cfg.require_kyc ? (xc ? "KYC approved by operations (client area)" : "KYC approved by operations or compliance") : "KYC (not required by settings)", ok: !cfg.require_kyc || kycOk, detail: xc ? "KYC: " + ((xc.kyc || {}).status || "not sent") : "" },
        { id: "first", label: "No earlier $" + cfg.amount + " account for this phone or email", ok: !prev.length, detail: prev.length ? "Already given on " + prev.map(b => (store.get("leads", b.lead_id) || {}).reference).join(", ") : "" },
        { id: "contact", label: "Not on the do-not-contact list", ok: !l.dnc },
        { id: "open", label: "Lead is open (not lost or invalid)", ok: l.stage !== "lost" && l.stage !== "invalid" },
        { id: "cap", label: cfg.monthly_cap ? `Monthly limit: ${issued} of ${cfg.monthly_cap} used` : "No monthly limit", ok: !cfg.monthly_cap || issued < cfg.monthly_cap },
      ];
      return { ok: checks.every(c => c.ok), checks, terms: bonusTerms(), existing: prev.map(bonusRow) };
    }
    function bonusTerms() {
      const c = bonusCfg();
      return [`The $${c.amount} is credited by ${settings().company} to a trading account in the client's own name.`, `The $${c.amount} itself can never be withdrawn.`, `It expires ${c.expiry_days} days after it is credited.`,
        `Profit can be withdrawn after trading at least ${c.min_lots} lots, up to $${c.max_profit} in total${c.withdraw_needs_deposit ? ", and only after the client makes their own first deposit" : ""}.`, "One per person, household, phone number and email. Abuse or duplicate accounts cancel the offer.", "CFDs are leveraged products and carry a high risk of losing money."];
    }
    function bonusRow(b) {
      const l = store.get("leads", b.lead_id), paid = sum(arr(b.withdrawals).filter(w => w.status === "paid").map(w => w.amount));
      return Object.assign({}, b, { lead: brief(l), owner_name: userName(b.owner_id), requested_by_name: userName(b.requested_by), approved_by_name: b.approved_by ? userName(b.approved_by) : "", paid_out: paid,
        days_left: b.expires_at && BONUS_LIVE.includes(b.status) ? Math.ceil((Date.parse(b.expires_at) - nowMs()) / 864e5) : null, source: l ? l.utm_source || "direct" : "", campaign: l ? l.utm_campaign || "" : "",
        mt5_match: b.status === "requested" ? bonusMatch(b) : null }); // api mode: the BONUS <id> deal Absel Markets made in MT5 Manager
    }
    function requestBonus(u, leadId, p = {}) {
      const l = leadFor(u, leadId, true), el = bonusEligibility(u, leadId);
      if (!el.ok) throw new CrmError("Not eligible yet: " + el.checks.filter(c => !c.ok).map(c => c.label).join("; ") + ".", 422);
      if (!p.terms_accepted) throw new CrmError("Confirm the client accepted the terms.", 422, { terms_accepted: "Required" });
      const cfg = bonusCfg();
      const b = { id: newId("BN"), lead_id: l.id, owner_id: l.owner_id, amount: cfg.amount, status: "requested", account_id: clean(p.account_id || l.account_id, 40), note: clean(p.note, 500),
        terms_accepted_at: nowIso(), terms: el.terms, requested_by: u.id, created_at: nowIso(), approved_by: null, credited_at: null, expires_at: null, lots: 0, profit: 0, balance: 0, withdrawals: [], ended_at: null, converted_at: null, reject_reason: "" };
      store.put("bonuses", b); l.bonus_status = "requested";
      activity(l, u, "bonus", { action: "requested", amount: b.amount, label: `$${b.amount} account requested` });
      saveLead(l);
      if (isMgr(u) && p.approve && mt5Mode() !== "api") return decideBonus(u, b.id, true, { account_id: b.account_id }); // api mode: confirmed once MT5 shows the credit
      store.all("users").filter(x => x.active !== false && (x.role === "manager" || x.role === "admin")).forEach(x => notify(x.id, `🎁 $${b.amount} account to approve: ${l.first_name} ${l.last_name} (${userName(l.owner_id)})`, l.id, "bonus"));
      return bonusRow(b);
    }
    function decideBonus(u, id, approve, p = {}) {
      need(u, isMgr, "Only sales managers approve the $100 accounts.");
      const b = store.get("bonuses", id); if (!b) throw new CrmError("Not found.", 404);
      if (b.status !== "requested") throw new CrmError("This request was already " + b.status + ".");
      const l = store.get("leads", b.lead_id);
      if (approve) {
        // the rules again, now: the client may have deposited, been rejected in KYC or got another bonus since the request (Dec 28)
        const el = bonusEligibility(u, b.lead_id, b.id); if (!el.ok) throw new CrmError("Not eligible any more: " + el.checks.filter(z => !z.ok).map(z => z.label + (z.detail ? " (" + z.detail + ")" : "")).join("; ") + ". Reject it instead.", 422);
        // api mode: Absel Markets credits it in MT5 Manager with BONUS <id>; confirm the matched deal, or say why there is none
        const m = bonusMatch(b); let rec = null;
        if (m && p.mt5_ticket) { if (!m.ok || String(p.mt5_ticket) !== String(m.tickets[0])) throw new CrmError("The MT5 deal doesn’t match this request any more. Reload and check the warning."); rec = { matched: true, ticket: m.tickets[0], by: u.id, at: nowIso() }; p.account_id = m.legs[0].deals[0].login; }
        else if (m) { const why = clean(p.no_match_reason, 300); if (!why) throw new CrmError(m.seen ? "The MT5 deal doesn’t match (" + m.warn.join("; ") + "). Say why you confirm it anyway." : "No MT5 deal with “" + m.comment + "” was found. Say why you confirm without it.", 422, { no_match_reason: "Required" }); rec = { matched: false, reason: why, warn: m.warn, by: u.id, at: nowIso() }; }
        const acc = clean(p.account_id || b.account_id, 40); if (!acc) throw new CrmError("Enter the trading account number the $" + b.amount + " was credited to.", 422, { account_id: "Required" });
        if (rec) b.mt5 = rec;
        const now = nowIso(), cfg = bonusCfg();
        Object.assign(b, { status: "credited", account_id: acc, approved_by: u.id, credited_at: now, expires_at: new Date(nowMs() + cfg.expiry_days * 864e5).toISOString(), balance: b.amount });
        if (l) { l.bonus_status = "credited"; l.reached = l.reached || {}; l.reached.bonus = l.reached.bonus || now; if (!l.account_id) l.account_id = acc; activity(l, u, "bonus", { action: "credited", amount: b.amount, label: `${b.amount} credited to account ${acc}${b.mt5 ? (b.mt5.matched ? " (seen in MT5, deal #" + b.mt5.ticket + ")" : " (confirmed without an MT5 match: " + b.mt5.reason + ")") : ""}, expires ${b.expires_at.slice(0, 10)}` }); saveLead(l); }
        store.put("bonuses", b);
        if (b.owner_id && b.owner_id !== u.id) notify(b.owner_id, `🎁 $${b.amount} credited for ${l ? l.first_name + " " + l.last_name : "your client"}. Call them to start trading`, b.lead_id, "bonus");
        if (l) fire("bonus_credited", l);
      } else {
        const why = clean(p.reason, 300); if (!why) throw new CrmError("Say why it's rejected.", 422, { reason: "Required" });
        Object.assign(b, { status: "rejected", approved_by: u.id, reject_reason: why, ended_at: nowIso() }); store.put("bonuses", b);
        if (l) { l.bonus_status = "rejected"; activity(l, u, "bonus", { action: "rejected", amount: b.amount, label: "$" + b.amount + " request rejected: " + why }); saveLead(l); }
        if (b.requested_by !== u.id) notify(b.requested_by, `$${b.amount} request rejected for ${l ? l.first_name + " " + l.last_name : "a client"}: ${why}`, b.lead_id, "warn");
      }
      return bonusRow(b);
    }
    function endBonus(b, status, by) {
      b.status = status; b.ended_at = nowIso(); store.put("bonuses", b);
      const l = store.get("leads", b.lead_id); if (!l) return;
      l.bonus_status = status;
      activity(l, by || SYSTEM, "bonus", { action: status, amount: b.amount, label: { expired: `$${b.amount} account expired`, used_up: `$${b.amount} account used up`, converted: "Converted: client deposited own money", cancelled: `$${b.amount} account cancelled` }[status] || status });
      saveLead(l);
      if (status === "expired" || status === "used_up") fire("bonus_ended", l);
    }
    // Agents or back-office record progress from the trading platform (no MT5 link yet)
    function updateBonus(u, id, p = {}) {
      const b = store.get("bonuses", id); if (!b) throw new CrmError("Not found.", 404);
      const l = leadFor(u, b.lead_id, true);
      if (!BONUS_LIVE.includes(b.status)) throw new CrmError("Only active $" + b.amount + " accounts can be updated.");
      const num = (v, min) => { const n = Number(v); return isNaN(n) ? undefined : Math.max(min, Math.round(n * 100) / 100); };
      const lots = num(p.lots, 0), profit = num(p.profit, -1e9), balance = num(p.balance, 0);
      if (lots !== undefined) b.lots = lots; if (profit !== undefined) b.profit = profit; if (balance !== undefined) b.balance = balance;
      if (b.lots > 0 && b.status === "credited") { b.status = "traded"; l.bonus_status = "traded"; l.reached = l.reached || {}; l.reached.bonus_traded = l.reached.bonus_traded || nowIso(); }
      b.updated_at = nowIso(); store.put("bonuses", b);
      activity(l, u, "bonus", { action: "progress", amount: b.amount, label: `$${b.amount} account: ${b.lots} lots, profit $${b.profit}, balance $${b.balance}` });
      saveLead(l);
      if (p.end === "used_up") endBonus(b, "used_up", u);
      return bonusRow(b);
    }
    function requestBonusWithdrawal(u, id, amount) {
      const b = store.get("bonuses", id); if (!b) throw new CrmError("Not found.", 404);
      const l = leadFor(u, b.lead_id, true), cfg = bonusCfg(), a = Math.round(Number(amount) * 100) / 100;
      if (!BONUS_LIVE.includes(b.status) && b.status !== "converted") throw new CrmError("This account is no longer active.");
      if (!(a > 0)) throw new CrmError("Enter the amount.", 422, { amount: "Required" });
      if (b.lots < cfg.min_lots) throw new CrmError(`The client must trade at least ${cfg.min_lots} lots first (now ${b.lots}).`);
      if (cfg.withdraw_needs_deposit && l.stage !== "funded") throw new CrmError("Profit can be withdrawn only after the client's own first deposit.");
      const taken = sum(arr(b.withdrawals).filter(w => w.status !== "rejected").map(w => w.amount));
      if (a > b.profit - taken + 0.001) throw new CrmError(`Only profit can be withdrawn: $${Math.max(0, b.profit - taken)} available.`);
      if (taken + a > cfg.max_profit + 0.001) throw new CrmError(`Maximum withdrawable profit is $${cfg.max_profit} (already $${taken}).`);
      b.withdrawals = arr(b.withdrawals).concat([{ id: newId("W"), amount: a, status: "requested", requested_by: u.id, requested_at: nowIso() }]); store.put("bonuses", b);
      activity(l, u, "bonus", { action: "withdrawal_requested", amount: a, label: `Profit withdrawal requested: $${a}` }); saveLead(l);
      store.all("users").filter(x => x.active !== false && (x.role === "manager" || x.role === "admin")).forEach(x => notify(x.id, `💸 Profit withdrawal to approve: $${a} for ${l.first_name} ${l.last_name}`, l.id, "bonus"));
      return bonusRow(b);
    }
    function decideBonusWithdrawal(u, id, wid, approve, reason) {
      need(u, isMgr, "Only sales managers approve withdrawals.");
      const b = store.get("bonuses", id); if (!b) throw new CrmError("Not found.", 404);
      const w = arr(b.withdrawals).find(x => x.id === wid); if (!w || w.status !== "requested") throw new CrmError("Nothing to approve.");
      if (!approve && !clean(reason)) throw new CrmError("Say why.", 422, { reason: "Required" });
      Object.assign(w, { status: approve ? "paid" : "rejected", decided_by: u.id, decided_at: nowIso(), reason: clean(reason, 300) }); store.put("bonuses", b);
      const l = store.get("leads", b.lead_id);
      if (l) { activity(l, u, "bonus", { action: approve ? "withdrawal_paid" : "withdrawal_rejected", amount: w.amount, label: approve ? `Profit paid out: $${w.amount}` : `Profit withdrawal rejected: ${w.reason}` }); saveLead(l); }
      if (w.requested_by !== u.id) notify(w.requested_by, approve ? `Profit of $${w.amount} paid to ${l ? l.first_name : "client"}. Good moment to ask for a deposit` : `Withdrawal rejected: ${w.reason}`, b.lead_id, approve ? "win" : "warn");
      return bonusRow(b);
    }
    function cancelBonus(u, id, reason) {
      const b = store.get("bonuses", id); if (!b) throw new CrmError("Not found.", 404);
      if (b.status === "requested" && (b.requested_by === u.id || isMgr(u))) { leadFor(u, b.lead_id, true); endBonus(b, "cancelled", u); return bonusRow(b); }
      need(u, isMgr, "Only sales managers can cancel an active account.");
      if (!BONUS_LIVE.includes(b.status)) throw new CrmError("Already ended.");
      b.reject_reason = clean(reason, 300); endBonus(b, "cancelled", u); return bonusRow(b);
    }
    function listBonuses(u, f = {}) {
      let rows = store.all("bonuses").filter(b => { const l = store.get("leads", b.lead_id); return l && canSee(u, l) && (seesAll(u) || b.owner_id === u.id || b.requested_by === u.id); });
      if (f.status === "withdrawals") rows = rows.filter(b => arr(b.withdrawals).some(w => w.status === "requested"));
      else if (f.status === "active") rows = rows.filter(b => BONUS_LIVE.includes(b.status));
      else if (f.status === "ended") rows = rows.filter(b => ["expired", "used_up", "cancelled", "rejected"].includes(b.status));
      else if (f.status) rows = rows.filter(b => b.status === f.status);
      if (f.owner && seesAll(u)) rows = rows.filter(b => b.owner_id === f.owner);
      rows.sort((a, b) => (a.status === "requested" ? 0 : 1) - (b.status === "requested" ? 0 : 1) || b.created_at.localeCompare(a.created_at));
      return rows.slice(0, 500).map(bonusRow);
    }
    function bonusForLead(leadId) { return store.all("bonuses").filter(b => b.lead_id === leadId).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(bonusRow); }
    // FTD verified → the $100 track converted; expired accounts end automatically
    function convertBonuses(l) { store.all("bonuses").filter(b => b.lead_id === l.id && ["credited", "traded", "expired", "used_up"].includes(b.status)).forEach(b => { b.converted_at = nowIso(); endBonus(b, "converted"); }); }
    function journeyTick() {
      let n = 0; const now = nowIso();
      store.all("bonuses").filter(b => BONUS_LIVE.includes(b.status) && b.expires_at && b.expires_at <= now).forEach(b => { endBonus(b, "expired"); n++; });
      return n;
    }
    function journeyFlags(l) {
      const b = store.all("bonuses").filter(x => x.lead_id === l.id).sort((a, c) => c.created_at.localeCompare(a.created_at))[0];
      return { demo: l.demo && l.demo.given_at ? (l.demo.active_at ? "active" : l.demo.first_trade_at ? "traded" : "given") : "", bonus: b ? b.status : "", bonus_profit: b ? b.profit : 0, bonus_days_left: b && b.expires_at && BONUS_LIVE.includes(b.status) ? Math.ceil((Date.parse(b.expires_at) - nowMs()) / 864e5) : null };
    }
    function journeyQueue(u) {
      const mine = store.all("leads").filter(l => l.owner_id === u.id && OPEN.has(l.stage)), now = nowMs();
      const demoIdle = mine.filter(l => l.demo && l.demo.given_at && !l.demo.first_trade_at && now - Date.parse(l.demo.given_at) > 2 * 864e5).map(l => Object.assign(brief(l), { why: "Demo given " + Math.floor((now - Date.parse(l.demo.given_at)) / 864e5) + " days ago, no trade yet" }));
      const live = store.all("bonuses").filter(b => b.owner_id === u.id && BONUS_LIVE.includes(b.status));
      const expiring = live.filter(b => Date.parse(b.expires_at) - now < 3 * 864e5).map(b => Object.assign(brief(store.get("leads", b.lead_id)), { why: `$${b.amount} expires in ${Math.max(0, Math.ceil((Date.parse(b.expires_at) - now) / 864e5))} days` }));
      const profit = live.filter(b => b.profit > 0).map(b => Object.assign(brief(store.get("leads", b.lead_id)), { why: `In profit: $${b.profit} on the $${b.amount} account. Ask for a deposit` }));
      return { demo_idle: demoIdle.filter(x => x.id), bonus_expiring: expiring.filter(x => x.id), bonus_profit: profit.filter(x => x.id) };
    }

    Object.assign(REPORTS, {
      journey(u, s) {
        const c = s.cohort, n = c.length, has = k => l => l.reached && l.reached[k];
        const funded = l => l.reached && l.reached.funded;
        const step = (label, list) => ({ label, n: list.length, of_total: pct(list.length, n) });
        const steps = [step("Leads", c), step("Spoke to client", c.filter(l => l.first_connected_at)), step("Demo given", c.filter(has("demo"))), step("Demo active", c.filter(has("demo_active"))), step("Registered", c.filter(has("registered"))), step("KYC verified", c.filter(has("kyc"))),
          step("$" + bonusCfg().amount + " credited", c.filter(has("bonus"))), step("$" + bonusCfg().amount + " traded", c.filter(has("bonus_traded"))), step("Funded with own money (FTD)", c.filter(funded))];
        const route = (label, list) => ({ label, leads: list.length, funded: list.filter(funded).length, conversion: pct(list.filter(funded).length, list.length), ftd_amount: sum(list.filter(funded).map(l => l.deposit_amount)) });
        const routes = [route("Direct (no demo, no $" + bonusCfg().amount + ")", c.filter(l => !has("demo")(l) && !has("bonus")(l))), route("Demo only", c.filter(l => has("demo")(l) && !has("bonus")(l))), route("$" + bonusCfg().amount + " account (with or without demo)", c.filter(has("bonus")))];
        const bs = store.all("bonuses").filter(b => s.leadIds.has(b.lead_id) && s.inR(b.created_at) && (!s.f.agent || b.owner_id === s.f.agent));
        const credited = bs.filter(b => b.credited_at), conv = credited.filter(b => b.status === "converted");
        const paid = sum(credited.flatMap(b => arr(b.withdrawals).filter(w => w.status === "paid").map(w => w.amount)));
        const issuedCost = sum(credited.map(b => b.amount)), cost = issuedCost + paid;
        const days = conv.map(b => (Date.parse(b.converted_at) - Date.parse(b.credited_at)) / 864e5).filter(x => x >= 0);
        const ftdFromBonus = sum(conv.map(b => (store.get("leads", b.lead_id) || {}).deposit_amount || 0));
        const grp = key => [...groupBy(credited, key)].map(([k, list]) => { const cv = list.filter(b => b.status === "converted"); const pd = sum(list.flatMap(b => arr(b.withdrawals).filter(w => w.status === "paid").map(w => w.amount))); return { k, credited: list.length, converted: cv.length, conversion: pct(cv.length, list.length), cost: sum(list.map(b => b.amount)) + pd, ftd_amount: sum(cv.map(b => (store.get("leads", b.lead_id) || {}).deposit_amount || 0)) }; }).map(x => Object.assign(x, { cost_per_ftd: x.converted ? Math.round(x.cost / x.converted) : null })).sort((a, b) => b.credited - a.credited);
        const lead = b => store.get("leads", b.lead_id) || {};
        return { range: s.f, steps, routes, programme: { requested: bs.length, credited: credited.length, rejected: bs.filter(b => b.status === "rejected").length, active: credited.filter(b => BONUS_LIVE.includes(b.status)).length, traded: credited.filter(b => b.lots > 0).length,
          expired: credited.filter(b => ["expired", "used_up"].includes(b.status)).length, converted: conv.length, conversion: pct(conv.length, credited.length), issued_cost: issuedCost, profit_paid: paid, total_cost: cost, cost_per_ftd: conv.length ? Math.round(cost / conv.length) : null, ftd_amount: ftdFromBonus, median_days: days.length ? Math.round(median(days) * 10) / 10 : null },
          by_agent: grp(b => userName(b.owner_id)), by_source: grp(b => (lead(b).utm_source || "direct") + " / " + (lead(b).utm_campaign || "(none)")), by_country: grp(b => lead(b).country || "(unknown)") };
      },
    });

    /* =====================================================================
       CLIENT PORTAL (Absel Global client area) + OPERATIONS back office
       Clients only ever see Absel Global. Accounts and money are handled at the licensed
       broker by the operations team, who record each step here.
       ===================================================================== */
    const OPEN_PAY = ["pending", "first_approved", "approved", "paid"]; // paid = received by the payment gateway, waiting to be credited in MT5 (by operations, in MT5 Manager)
    const isOps = u => isAdmin(u) || u.role === "operations";
    const isKyc = u => isOps(u) || u.role === "compliance";
    const portalCfg = () => { const d = clone(DEFAULT_SETTINGS.portal), s = settings().portal || {}; return Object.assign(d, s, { account_types: arr(s.account_types).length ? s.account_types : d.account_types, methods: arr(s.methods).length ? s.methods : d.methods }); };
    const hashToken = t => (opts.hashToken ? opts.hashToken(String(t)) : "h:" + String(t));
    const randToken = () => (opts.random ? base32Encode(opts.random(20)) : rand(32)).toLowerCase();
    const money2 = v => Math.round((Number(v) || 0) * 100) / 100;
    const KYC_KINDS = [{ id: "kyc_id", label: "ID document (passport, ID card or driving licence)", required: true }, { id: "kyc_id_back", label: "Back of ID card (if it has one)" }, { id: "kyc_address", label: "Proof of address (utility bill or bank statement, last 3 months)", required: true }, { id: "kyc_selfie", label: "Selfie holding your ID" }];
    const ACC_OPEN = ["open"];
    const clientOf = c => { const x = store.get("clients", c && c.id); if (!x || x.status === "closed") throw new CrmError("Please sign in again.", 401); return x; };
    const opsUsers = (kyc) => store.all("users").filter(x => x.active !== false && (x.role === "admin" || x.role === "operations" || (kyc && x.role === "compliance")));
    const leadOfClient = x => x && x.lead_id ? store.get("leads", x.lead_id) : null;
    // security changes kept on the client for the risk check (S1 account takeover): password, 2-step
    function secEvent(x, what) { x.security_events = arr(x.security_events).concat([{ at: nowIso(), what }]).slice(-20); store.put("clients", x); }
    function portalLog(x, label, extra = {}) {
      const l = leadOfClient(x); if (!l) return;
      activity(l, extra.by || SYSTEM, "portal", Object.assign({ label }, extra.data || {})); saveLead(l);
    }
    function clientMail(x, tplId, extraVars = {}, secret) {
      const l = leadOfClient(x), t = store.get("templates", tplId); if (!l || !t || t.active === false) return null;
      const t2 = Object.assign({}, t, { subject: renderVars(t.subject, extraVars), body: renderVars(t.body, extraVars) });
      if (secret && secret.pw_account) t2.body = withPwLine(t2.body);
      return queueMessage(l, SYSTEM, t2, { transactional: true, pw_account: secret && secret.pw_account });
    }
    /* MT5 password in the account-opened email. The message log only ever holds PW_MARK; the password is put in at the moment
       of sending (pwMailFor) from a.pw_mail, which is deleted as soon as the email has gone (or finally failed). */
    const PW_MARK = "•••••••• (hidden in the log)";
    function withPwLine(body) {
      let b = String(body || "");
      if (/\{\{\s*password\s*\}\}/.test(b)) return b.replace(/\{\{\s*password\s*\}\}/g, PW_MARK);
      b = b.replace(/For your security, your password is shown once in the client area: /, "You can also see your password once in the client area: ");
      const lines = b.split("\n"), i = lines.findIndex(z => /^\s*Server\s*:/i.test(z)), j = i >= 0 ? i : lines.findIndex(z => /MT5 login\s*:/i.test(z));
      if (j >= 0) lines.splice(j + 1, 0, "MT5 password: " + PW_MARK); else lines.push("", "MT5 password: " + PW_MARK);
      return lines.join("\n");
    }
    function pwMailFor(m) {
      if (!m || !m.pw_account) return m;
      const a = store.get("accounts", m.pw_account), pw = a && a.pw_mail;
      return Object.assign({}, m, { body: String(m.body).split(PW_MARK).join(pw || "shown once in your client area") });
    }
    function pwMailDone(id) {
      const m = store.get("messages", id); if (!m || !m.pw_account) return;
      const a = store.get("accounts", m.pw_account); if (a && a.pw_mail) { delete a.pw_mail; store.put("accounts", a); }
    }
    const renderVars = (s, v) => String(s || "").replace(/\{\{\s*(amount|account|login|server|reason|reference|method|account_type|code|link|period|campaign|deposit_amount|percent|leverage|balance|days)\s*\}\}/g, (m, k) => v[k] != null ? String(v[k]) : m);
    const pubAccount = a => { const o = Object.assign({}, a); o.has_password = !!o.pw_once; delete o.pw_once; delete o.pw_mail; return o; };
    const clientGateway = g => g ? { provider: g.provider, status: g.status, address: g.address || "", network: g.network || "", currency: g.currency || "", payment_page: g.payment_page || "", expires_at: g.expires_at || null, target: g.target || "", rate: g.rate || null, paid: g.paid || "0", txid: g.txid || "" } : undefined;
    const clientPayment = p => { const o = Object.assign(pubPayment(p), { gateway: clientGateway(p.gateway) }); delete o.mt5; delete o.manual; delete o.risk; return o; }; // risk checks are staff-only
    const pubPayment = p => Object.assign({}, p, { account: p.account_id ? (store.get("accounts", p.account_id) || {}).login || "" : "", to_account: p.to_account_id ? (store.get("accounts", p.to_account_id) || {}).login || "" : "" });
    function pubClient(x) {
      const o = {}; ["id", "email", "first_name", "last_name", "dial_code", "phone", "phone_verified_at", "country", "city", "address", "postcode", "dob", "nationality", "status", "created_at", "email_verified_at", "last_login_at", "ref_code", "lead_id", "terms_accepted_at"].forEach(k => o[k] = x[k] == null ? "" : x[k]);
      o.kyc = Object.assign({ status: "none" }, x.kyc || {}); o.totp_enabled = !!x.totp_enabled; o.locked = !!(x.locked_until && Date.parse(x.locked_until) > nowMs());
      return o;
    }

    /* ---------- sign-up, sign-in, email verification, password reset ---------- */
    function portalRegister(data = {}, meta = {}) {
      const cfg = portalCfg(); if (!cfg.enabled) throw new CrmError("Registration is closed right now.");
      const email = lc(data.email).slice(0, 160);
      const f = { first_name: clean(data.first_name, 60), last_name: clean(data.last_name, 60), email, dial_code: "+" + digits(data.dial_code).slice(0, 4), phone: digits(data.phone).slice(0, 15), country: clean(data.country, 80) };
      const e = {};
      if (!f.first_name) e.first_name = "Enter your first name"; if (!f.last_name) e.last_name = "Enter your last name";
      if (!EMAIL_RE.test(email)) e.email = "Enter a valid email"; if (f.phone.length < 6) e.phone = "Enter a valid phone number"; if (!f.country) e.country = "Select your country";
      if (!data.terms) e.terms = "Accept the terms to continue";
      if (Object.keys(e).length) throw new CrmError("Please check the highlighted fields.", 422, e);
      if (store.all("clients").some(x => x.email === email)) throw new CrmError("There's already an account with this email. Sign in or reset your password.", 422, { email: "Already registered" });
      checkPassword(data.password, email.split("@")[0]);
      if (!opts.hashPassword) throw new CrmError("Registration isn't available here.");
      // Link to the lead the sales team already works, or create one
      // Every registration is a lead: link to the person sales already knows (same email, else same phone), never a second copy
      const key = phoneKey(f.dial_code, f.phone), rank = x => (x.email === email ? 0 : 2) + (OPEN.has(x.stage) || x.stage === "funded" ? 0 : 1);
      const att = { utm_source: lc(data.utm_source).slice(0, 60), utm_medium: lc(data.utm_medium).slice(0, 60), utm_campaign: clean(data.utm_campaign, 160), utm_content: clean(data.utm_content, 160), utm_term: clean(data.utm_term, 160), gclid: clean(data.gclid, 200), fbclid: clean(data.fbclid, 200), ref_code: clean(data.ref, 60), page_url: clean(data.landing, 500) };
      let l = store.all("leads").filter(x => !x.client_id && (x.email === email || (key.length >= 7 && x.phone_key === key))).sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at))[0];
      let linked = false;
      const ibCode = clean(data.ib || data.partner_code, 12).toUpperCase();
      if (!l) l = createLead(SYSTEM, Object.assign({ firstName: f.first_name, lastName: f.last_name, email, dialCode: f.dial_code, phone: f.phone, country: f.country, form: "client area", ip: meta.ip, user_agent: meta.ua, consent: true, ib: ibCode }, att, { utm_source: att.utm_source || "client-area" }), { source: "portal" });
      else {
        linked = true;
        if (!l.email) l.email = email;
        Object.keys(att).forEach(k => { if (att[k] && !l[k]) l[k] = att[k]; }); // first touch wins; later touches go to the timeline
        if (att.utm_source || att.utm_campaign) activity(l, SYSTEM, "portal", { label: `Came back via ${att.utm_source || "direct"}${att.utm_campaign ? " / " + att.utm_campaign : ""}` });
        if (l.ni) comeBack(l, "Registered in the client area");
        if (l.stage === "lost" || l.stage === "invalid") { const from = setStage(l, SYSTEM, l.connected_calls ? "contacted" : "new", { note: "Reopened: registered in the client area" }); l.lost_reason = ""; if (from !== false) fire("stage_changed", l, { from, to: l.stage }); }
        const ow = l.owner_id && store.get("users", l.owner_id);
        if (!ow || ow.active === false) { const pk = pickOwner(l); if (pk.owner) setOwner(l, pk.owner, SYSTEM, "Client-area registration"); }
        if (ibCode) ibAttributeLead(l, ibCode, "registration");
      }
      const x = Object.assign(f, { id: newId("C"), lead_id: l.id, password_hash: opts.hashPassword(String(data.password)), status: "active", kyc: { status: "none" }, created_at: nowIso(), last_login_at: nowIso(), terms_accepted_at: nowIso(), session_ver: 0, failed_logins: 0, locked_until: null, logins: [], ref_code: "R" + rand(6).toUpperCase(), referred_by: clean(data.ref, 60), city: "", address: "", postcode: "", dob: "", nationality: "" });
      const tok = randToken(); x.verify_hash = hashToken(tok); x.verify_exp = new Date(nowMs() + 48 * 3600e3).toISOString();
      x.signup_ip = clean(meta.ip, 64);
      store.put("clients", x);
      l.client_id = x.id; l.tags = [...new Set(arr(l.tags).concat(["Client area"]))];
      ibAttachClient(x, l);
      l.reached = l.reached || {}; l.reached.client_area = l.reached.client_area || nowIso();
      activity(l, SYSTEM, "portal", { label: linked ? "Registered in the client area (matched to this lead)" : "Registered in the client area" }); saveLead(l);
      if (l.owner_id) notify(l.owner_id, `🧾 ${f.first_name} ${f.last_name} registered in the client area. Call to help with documents and the first deposit`, l.id, "portal");
      fire("client_registered", l);
      return { client: pubClient(x), verify_token: tok };
    }
    function portalResendVerify(c) {
      const x = clientOf(c); if (x.email_verified_at) throw new CrmError("Your email is already verified.");
      const tok = randToken(); x.verify_hash = hashToken(tok); x.verify_exp = new Date(nowMs() + 48 * 3600e3).toISOString(); x.verify_sent_at = nowIso(); store.put("clients", x);
      return { email: x.email, first_name: x.first_name, verify_token: tok };
    }
    // Staff: send the client a new verification link. Admin, operations and sales managers for any client; a sales agent for their own clients.
    const canResendVerify = (u, x) => { const l = leadOfClient(x); return isOps(u) || isMgr(u) || (u.role === "agent" && !!l && l.owner_id === u.id); };
    function staffResendVerify(u, clientId) {
      const x = store.get("clients", clientId); if (!x) throw new CrmError("Client not found.", 404);
      need(u, y => canResendVerify(y, x), "Only admins, operations, sales managers and the client's own agent can resend the verification email.");
      if (x.status === "closed") throw new CrmError("This client-area account is closed.");
      if (x.email_verified_at) throw new CrmError("This client's email is already verified.");
      const last = x.verify_sent_at ? nowMs() - Date.parse(x.verify_sent_at) : Infinity;
      if (last < 120e3) throw new CrmError(`A verification email was sent ${Math.max(1, Math.round(last / 1000))} seconds ago. Wait 2 minutes before sending another.`, 429);
      const day = localDay(nowIso()), sends = x.verify_sends && x.verify_sends.day === day ? x.verify_sends.n : 0;
      if (sends >= 5) throw new CrmError("5 verification emails were already sent today. Check the email address with the client, or ask an admin to verify it.", 429);
      const tok = randToken(); Object.assign(x, { verify_hash: hashToken(tok), verify_exp: new Date(nowMs() + 48 * 3600e3).toISOString(), verify_sent_at: nowIso(), verify_sends: { day, n: sends + 1 } }); store.put("clients", x);
      portalLog(x, `Verification email sent again by ${userName(u.id)}`, { by: u });
      return { email: x.email, first_name: x.first_name, verify_token: tok };
    }
    // Admin only: confirm the email without the client clicking the link (e.g. confirmed by phone). The reason is kept on the client and in the timeline.
    function staffVerifyEmail(u, clientId, reason) {
      need(u, isAdmin, "Only an admin can mark an email as verified.");
      const x = store.get("clients", clientId); if (!x) throw new CrmError("Client not found.", 404);
      if (x.email_verified_at) throw new CrmError("This client's email is already verified.");
      const why = clean(reason, 300); if (why.length < 5) throw new CrmError("Write why you're verifying it without the link (e.g. \"Confirmed by phone with the client\").", 422, { reason: "Required" });
      Object.assign(x, { email_verified_at: nowIso(), email_verified_by: u.id, email_verified_note: why, verify_hash: null }); store.put("clients", x);
      portalLog(x, `Email marked as verified by ${userName(u.id)} without the link: ${why}`, { by: u });
      logSecurity(u, "client_email_verified_by_admin", null, { username: x.email });
      return { ok: true, email_verified_at: x.email_verified_at };
    }
    function portalVerifyEmail(token) {
      const h = hashToken(clean(token, 100)), x = store.all("clients").find(y => y.verify_hash && y.verify_hash === h);
      if (!x || Date.parse(x.verify_exp) < nowMs()) throw new CrmError("This link has expired. Sign in and ask for a new one.");
      x.email_verified_at = nowIso(); x.verify_hash = null; store.put("clients", x); portalLog(x, "Email verified");
      return { ok: true, email: x.email };
    }
    function portalAuthLookup(email) {
      const x = store.all("clients").find(y => y.email === lc(email)); if (!x) return { client: null };
      return { client: { id: x.id, password_hash: x.password_hash, active: x.status === "active", locked: !!(x.locked_until && Date.parse(x.locked_until) > nowMs()), locked_until: x.locked_until, totp_enabled: !!x.totp_enabled, session_ver: x.session_ver || 0 } };
    }
    function portalAuthResult(email, outcome, meta = {}) {
      const x = store.all("clients").find(y => y.email === lc(email)); if (!x) return null;
      x.logins = arr(x.logins).concat([{ at: nowIso(), outcome, ip: clean(meta.ip, 64), ua: clean(meta.ua, 160) }]).slice(-20);
      if (outcome === "ok") { x.failed_logins = 0; x.locked_until = null; x.last_login_at = nowIso(); }
      else if (outcome === "bad_password" || outcome === "bad_code") { x.failed_logins = (x.failed_logins || 0) + 1; if (x.failed_logins >= LOCK_AFTER) { x.locked_until = new Date(nowMs() + LOCK_MIN * 60000).toISOString(); x.failed_logins = 0; } }
      store.put("clients", x);
      return outcome === "ok" ? { id: x.id, session_ver: x.session_ver || 0 } : null;
    }
    const portalTotpCheck = (id, code) => { const x = store.get("clients", id); return !!(x && x.totp_enabled && totpVerify(x.totp_secret, code, nowMs())); };
    function portalForgot(email) {
      const x = store.all("clients").find(y => y.email === lc(email)); if (!x || x.status !== "active") return null;
      const tok = randToken(); x.reset_hash = hashToken(tok); x.reset_exp = new Date(nowMs() + 3600e3).toISOString(); store.put("clients", x);
      return { email: x.email, first_name: x.first_name, reset_token: tok };
    }
    function portalReset(token, password) {
      const h = hashToken(clean(token, 100)), x = store.all("clients").find(y => y.reset_hash && y.reset_hash === h);
      if (!x || Date.parse(x.reset_exp) < nowMs()) throw new CrmError("This reset link has expired. Ask for a new one.");
      checkPassword(password, x.email.split("@")[0]);
      x.password_hash = opts.hashPassword(String(password)); x.reset_hash = null; x.session_ver = (x.session_ver || 0) + 1; x.failed_logins = 0; x.locked_until = null;
      if (!x.email_verified_at) x.email_verified_at = nowIso(); // the link proved they own the email
      store.put("clients", x); secEvent(x, "password reset"); portalLog(x, "Password reset by the client"); { const l = leadOfClient(x); if (l) fire("password_changed", l); }
      return { ok: true };
    }
    function portalSetPassword(c, newPassword, passwordHash) {
      const x = clientOf(c); checkPassword(newPassword, x.email.split("@")[0]);
      x.password_hash = passwordHash || opts.hashPassword(String(newPassword)); x.session_ver = (x.session_ver || 0) + 1; store.put("clients", x);
      secEvent(x, "password changed"); portalLog(x, "Password changed by the client"); { const l = leadOfClient(x); if (l) fire("password_changed", l); } return { session_ver: x.session_ver };
    }
    function portalTotpBegin(c) {
      const x = clientOf(c); x.totp_pending = opts.random ? base32Encode(opts.random(20)) : rand(32).toUpperCase().replace(/[^A-Z2-7]/g, "A"); store.put("clients", x);
      const issuer = encodeURIComponent(portalCfg().brand);
      return { secret: x.totp_pending, otpauth: `otpauth://totp/${issuer}:${encodeURIComponent(x.email)}?secret=${x.totp_pending}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30` };
    }
    function portalTotpEnable(c, code) {
      const x = clientOf(c); if (!x.totp_pending || !totpVerify(x.totp_pending, code, nowMs())) throw new CrmError("That code is wrong or expired. Try the newest code.", 422, { code: "Wrong code" });
      x.totp_secret = x.totp_pending; x.totp_pending = null; x.totp_enabled = true; store.put("clients", x); secEvent(x, "2-step turned on"); portalLog(x, "Two-step login turned on"); { const l = leadOfClient(x); if (l) fire("2fa_changed", l, { two_factor_status: "on" }); } return pubClient(x);
    }
    function portalTotpDisable(c, code) {
      const x = clientOf(c); if (!x.totp_enabled || !totpVerify(x.totp_secret, code, nowMs())) throw new CrmError("That code is wrong or expired.", 422, { code: "Wrong code" });
      x.totp_enabled = false; x.totp_secret = null; store.put("clients", x); secEvent(x, "2-step turned off"); portalLog(x, "Two-step login turned off"); { const l = leadOfClient(x); if (l) fire("2fa_changed", l, { two_factor_status: "off" }); } return pubClient(x);
    }

    /* ---------- client area ---------- */
    function portalMe(c) {
      const x = clientOf(c), cfg = portalCfg(), l = leadOfClient(x);
      const accounts = store.all("accounts").filter(a => a.client_id === x.id && a.status !== "released").sort((a, b) => a.created_at.localeCompare(b.created_at)).map(pubAccount);
      const pays = store.all("payments").filter(p => p.client_id === x.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
      const docs = store.all("files").filter(f => f.client_id === x.id).map(f => ({ id: f.id, kind: f.kind, name: f.name, size: f.size, created_at: f.created_at, status: f.review || "pending" }));
      const owner = l ? store.get("users", l.owner_id) : null;
      const b = l ? store.all("bonuses").filter(z => z.lead_id === l.id && z.status !== "rejected" && z.status !== "cancelled").sort((p, q) => q.created_at.localeCompare(p.created_at))[0] : null;
      return {
        client: pubClient(x), accounts, blocked_types: portalCfg().account_types.filter(t => sameTypeBlocked(x, t.id)).map(t => t.id), payments: pays.slice(0, 50).map(clientPayment), docs, kyc_kinds: KYC_KINDS,
        totals: { deposits: sum(pays.filter(p => p.type === "deposit" && p.status === "completed").map(p => p.amount)), withdrawals: sum(pays.filter(p => p.type === "withdrawal" && p.status === "completed").map(p => p.amount)), pending: pays.filter(p => OPEN_PAY.includes(p.status)).length, balance: sum(accounts.filter(a => a.kind === "live" && a.status === "open").map(a => Number(a.balance) || 0)) },
        manager: owner ? { name: owner.name, phone: owner.phone || "", email: owner.email || "" } : null,
        ib: (() => { const pt = partnerOfClient(x.id); return pt ? { status: pt.status, code: pt.code || "" } : { status: "none", can_apply: ibCfg().enabled && (x.kyc || {}).status === "approved" }; })(),
        bonus: b ? { amount: b.amount, status: b.status, account_id: b.account_id, lots: b.lots, profit: b.profit, expires_at: b.expires_at, min_lots: bonusCfg().min_lots, max_profit: bonusCfg().max_profit } : null,
        banners: bannersFor(x, pays.some(p => p.type === "deposit" && p.status === "completed"), !!partnerOfClient(x.id)),
        config: { phone_otp: waCfg().phone_otp && waOtpOn(), brand: cfg.brand, legal_line: cfg.legal_line, risk_warning: cfg.risk_warning, support_email: cfg.support_email || settings().support_email, whatsapp: settings().whatsapp_number, account_types: (() => { const ip = ibPlanFor(x); return ip ? cfg.account_types.filter(t => ibGroupForType(x, t.id)) : cfg.account_types; })(), demo_account_types: demoTypes(), demo_options: clientDemoCfg(), demo_release_days: demoDays(), methods: cfg.methods.filter(m => m.enabled !== false), method_fields: publicFields(), fx: fxInr(), last_payout: x.last_payout || {}, require_kyc_for_live: cfg.require_kyc_for_live, mt5_api: mt5Mode() === "api", platform_links: cfg.platform_links },
      };
    }
    /* ---------- WhatsApp through Interakt (Dec 24). Mode: "off", "otp_only" (only one-time codes go out; every other WhatsApp
       message is skipped) or "all" (approved templates go out too). The Interakt API key is kept by the server, encrypted. ---------- */
    const WA_DEFAULT = { mode: "otp_only", otp_template: "", otp_lang: "en", otp_copy_button: true, phone_otp: true };
    const waCfg = () => Object.assign({}, WA_DEFAULT, settings().whatsapp || {});
    let waReady = () => false;
    const waOtpOn = () => waCfg().mode !== "off" && !!waCfg().otp_template && waReady();
    // "utility": only service messages (templates marked Transactional, e.g. KYC approved, account opened) go out; marketing is skipped
    function waMayGo(m) { const mode = waCfg().mode; if (mode === "all") return { ok: true }; if (mode === "off") return { ok: false, why: "WhatsApp is switched off (Settings › WhatsApp)" };
      if (mode === "otp_only") return { ok: false, why: "WhatsApp is set to one-time codes only (Settings › WhatsApp)" };
      const t = m && m.template_id ? store.get("templates", m.template_id) : null;
      return t && t.category === "transactional" ? { ok: true } : { ok: false, why: "WhatsApp is set to service (utility) messages only; this one is marketing (Settings › WhatsApp)" }; }
    function waUtilityList(u) { need(u, isAdmin); const autos = store.all("automations"); return store.all("templates").filter(t => t.channel === "whatsapp" && t.category === "transactional").map(t => ({ id: t.id, name: t.name, wa_template_name: t.wa_template_name || "", wa_language: t.wa_language || "en", params: arr(t.wa_params), active: t.active !== false, body: t.body,
      automations: autos.filter(a => arr(a.actions).some(x => x.type === "send_whatsapp" && x.template_id === t.id)).map(a => ({ id: a.id, name: a.name, active: a.active !== false })) })).sort((a, b) => a.name.localeCompare(b.name)); }
    // Test send of a service template with sample values (admin): what Interakt would get for a real client
    function waUtilityTestPayload(u, id) {
      need(u, isAdmin, "Only admins can send a test.");
      const t = store.get("templates", id); if (!t || t.channel !== "whatsapp") throw new CrmError("Choose a WhatsApp template.");
      if (!t.wa_template_name) throw new CrmError("Enter the Interakt code name and save first.");
      const v = { first_name: "Test", last_name: "Client", full_name: "Test Client", agent_name: u.name || "Absel Global", login: "12345678", server: "AbselMarkets-Live", account_type: "STP", account: "12345678", amount: "$100", method: "UPI", reference: "TEST-1", reason: "This is a test message", retry_url: "https://abselglobal.com/portal/", login_url: "https://abselglobal.com/portal/", company: settings().company || "Absel Global", leverage: "1:500", deposit_amount: "$100" };
      return waTemplateOf(t, v);
    }
    function saveWaUtility(u, id, d = {}) {
      need(u, isAdmin, "Only admins can change WhatsApp templates.");
      const t = store.get("templates", id); if (!t || t.channel !== "whatsapp" || t.category !== "transactional") throw new CrmError("Choose a service (utility) WhatsApp template.");
      const name = String(d.wa_template_name || "").trim().toLowerCase();
      if (name && !/^[a-z0-9_]{1,512}$/.test(name)) throw new CrmError("The code name uses small letters, numbers and _ only (as shown in Interakt).", 422, { wa_template_name: "Code name" });
      const params = arr(d.params).map(k => String(k || "").trim()).filter(Boolean);
      const bad = params.filter(k => !TEMPLATE_VARS.includes(k)); if (bad.length) throw new CrmError("Unknown value: " + bad.join(", "), 422, { params: "Unknown" });
      const on = !!d.on && !!name;
      Object.assign(t, { wa_template_name: name, wa_language: clean(d.wa_language, 12) || t.wa_language || "en", wa_params: params, active: on ? true : t.active, updated_at: nowIso() });
      if (d.body !== undefined && String(d.body).trim()) t.body = String(d.body).replace(/\r\n?/g, "\n").trim().slice(0, 1000);
      store.put("templates", t);
      // switch the WhatsApp-only automations that send it (ones that also send an email keep running; their WhatsApp step needs the link)
      store.all("automations").filter(a => arr(a.actions).length && arr(a.actions).every(x => x.type === "send_whatsapp") && arr(a.actions).some(x => x.template_id === t.id)).forEach(a => { a.active = on; store.put("automations", a); });
      logSecurity(u, "whatsapp_template", null, { detail: `${t.name}: ${name ? "linked to Interakt template " + name + " (" + t.wa_language + "), values " + (params.join(", ") || "none") : "not linked"}; ${on ? "on" : "off"}` });
      return waUtilityList(u);
    }
    function waSettingsView(u) { need(u, isAdmin, "Only admins can change WhatsApp settings."); return Object.assign(waCfg(), { ready: waReady() }); }
    function saveWaSettings(u, p = {}) {
      need(u, isAdmin, "Only admins can change WhatsApp settings.");
      const s = settings(), n = waCfg(), before = n.mode;
      if (p.mode !== undefined) n.mode = ["off", "otp_only", "utility", "all"].includes(p.mode) ? p.mode : "otp_only";
      if (p.otp_template !== undefined) { const t = String(p.otp_template || "").trim(); if (t && !/^[a-z0-9_]{1,512}$/.test(t)) throw new CrmError("The template code name uses small letters, numbers and _ only (as shown in Interakt).", 422, { otp_template: "Code name" }); n.otp_template = t; }
      if (p.otp_lang !== undefined) { const l = String(p.otp_lang || "").trim(); if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(l)) throw new CrmError("Enter the template language code, e.g. en or en_US.", 422, { otp_lang: "e.g. en" }); n.otp_lang = l; }
      ["otp_copy_button", "phone_otp"].forEach(k => { if (p[k] !== undefined) n[k] = !!p[k]; });
      s.whatsapp = n; store.put("settings", s);
      logSecurity(u, "whatsapp_settings", null, { detail: "WhatsApp settings changed" + (before !== n.mode ? ` (mode ${before} → ${n.mode})` : "") });
      return waSettingsView(u);
    }
    // Phone check at sign-up: a 6-digit code by WhatsApp. Only a hash of the code is kept; the code itself is never logged.
    const OTP_HASH = (id, code) => require("crypto").createHash("sha256").update("phone-otp:" + id + ":" + code).digest("hex");
    function portalPhoneOtpStart(c) {
      const x = clientOf(c); if (!waCfg().phone_otp || !waOtpOn()) throw new CrmError("Confirming your number by WhatsApp isn't available right now.");
      if (x.phone_verified_at) throw new CrmError("Your mobile number is already confirmed.");
      const num = digits(x.phone); if (!x.dial_code || num.length < 6) throw new CrmError("Add your mobile number in your profile first.");
      const o = x.phone_otp || {}, now = nowMs(), sent = arr(o.sent).filter(t => now - t < 864e5);
      if (sent.length && now - sent[sent.length - 1] < 60000) throw new CrmError(`Please wait ${Math.ceil((60000 - (now - sent[sent.length - 1])) / 1000)} seconds before asking for another code.`);
      if (sent.filter(t => now - t < 3600e3).length >= 5 || sent.length >= 10) throw new CrmError("Too many codes asked for. Try again later or contact support.");
      const code = String(require("crypto").randomInt(0, 1000000)).padStart(6, "0");
      x.phone_otp = { hash: OTP_HASH(x.id, code), exp: now + 10 * 60000, tries: 0, sent: sent.concat([now]) }; store.put("clients", x);
      const cfg = waCfg();
      return { dial_code: x.dial_code, phone: num, code, template: cfg.otp_template, lang: cfg.otp_lang, copy_button: cfg.otp_copy_button, masked: x.dial_code + " ••••" + num.slice(-3) };
    }
    function portalPhoneOtpFailed(c) { const x = clientOf(c); if (x.phone_otp) { x.phone_otp.sent = arr(x.phone_otp.sent).slice(0, -1); delete x.phone_otp.hash; store.put("clients", x); } }
    function portalPhoneOtpVerify(c, code) {
      const x = clientOf(c); if (x.phone_verified_at) return pubClient(x);
      const o = x.phone_otp || {}, k = digits(code);
      if (!o.hash || nowMs() > o.exp) throw new CrmError("That code has expired. Ask for a new one.");
      if ((o.tries || 0) >= 5) throw new CrmError("Too many wrong tries. Ask for a new code.");
      if (k.length !== 6 || OTP_HASH(x.id, k) !== o.hash) { o.tries = (o.tries || 0) + 1; x.phone_otp = o; store.put("clients", x); throw new CrmError("That code isn't right. Check the WhatsApp message and try again.", 422, { code: "Wrong code" }); }
      x.phone_verified_at = nowIso(); delete x.phone_otp; store.put("clients", x);
      const l = leadOfClient(x); if (l) { activity(l, SYSTEM, "portal", { label: "Mobile number confirmed by WhatsApp code" }); l.phone_verified = true; saveLead(l); }
      return pubClient(x);
    }
    function portalUpdateProfile(c, p = {}) {
      const x = clientOf(c), locked = x.kyc && x.kyc.status === "approved";
      const allowed = ["address", "city", "postcode", "dob", "nationality"].concat(locked ? [] : ["first_name", "last_name"]);
      const ch = [];
      allowed.forEach(k => { if (p[k] === undefined) return; const v = clean(p[k], k === "address" ? 200 : 80); if (v !== (x[k] || "")) { ch.push(k); x[k] = v; } });
      if (p.dob && !/^\d{4}-\d{2}-\d{2}$/.test(x.dob)) throw new CrmError("Enter your date of birth.", 422, { dob: "YYYY-MM-DD" });
      store.put("clients", x);
      const l = leadOfClient(x); if (l && ch.length) { if (x.city && !l.city) l.city = x.city; portalLog(x, "Profile updated: " + ch.join(", ")); }
      return pubClient(x);
    }
    function portalUploadKyc(c, f = {}) {
      if (IB_DOC_KINDS.some(k => k.id === f.kind)) return ibUploadDoc(c, f);
      const x = clientOf(c), kind = KYC_KINDS.some(k => k.id === f.kind) ? f.kind : null;
      if (!kind) throw new CrmError("Choose the document type.");
      if (x.kyc && x.kyc.status === "approved") throw new CrmError("Your documents are already approved. Contact support to update them.");
      const data = String(f.data || "");
      if (!FILE_RE.test(data)) throw new CrmError("Upload a JPG, PNG, WebP image or a PDF.");
      if (data.length > 6.5e6) throw new CrmError("That file is too big. Keep it under 4 MB.");
      const l = leadOfClient(x);
      const rec = { id: newId("F"), lead_id: l ? l.id : "", client_id: x.id, kind, name: clean(f.name, 120) || kind, type: data.slice(5, data.indexOf(";")), size: Math.round(data.length * 0.75), data, created_by: "client", created_at: nowIso(), review: "pending" };
      store.put("files", rec);
      const have = new Set(store.all("files").filter(z => z.client_id === x.id && z.review !== "rejected").map(z => z.kind));
      const complete = KYC_KINDS.filter(k => k.required).every(k => have.has(k.id));
      // The Documents page sends hold: true and the client presses "Submit for review" (portalSubmitKyc); other callers submit on completion as before
      const justComplete = !f.hold && complete && ["none", "rejected", "resubmit"].includes((x.kyc || {}).status);
      if (justComplete) {
        x.kyc = { status: "pending", submitted_at: nowIso() }; store.put("clients", x);
        opsUsers(true).forEach(u => notify(u.id, `🪪 Documents to review: ${x.first_name} ${x.last_name}`, l ? l.id : null, "ops"));
      }
      if (l) { activity(l, SYSTEM, "file", { file_id: rec.id, name: rec.name, kind }); if (!(l.checklist || {}).docs_uploaded && complete) { l.checklist = l.checklist || {}; l.checklist.docs_uploaded = { at: nowIso(), by: "client" }; } saveLead(l); if (justComplete) fire("documents_uploaded", l); }
      return { id: rec.id, kind, kyc: x.kyc };
    }
    // The client area reports a failed document upload (unreadable photo format, too big, network): shown on the client's timeline
    // "Submit for review" on the Documents page: ID, proof of address and selfie must be in (the selfie is needed for the face check)
    const KYC_SUBMIT = ["kyc_id", "kyc_address", "kyc_selfie"];
    /* ---------- client-area offer banners (Jan 2): managed by admins, shown on the client Home ---------- */
    const BANNER_STYLES = ["navy", "blue", "red", "gold", "green"];
    const BANNER_AUD = ["all", "not_verified", "verified_not_funded", "not_funded", "funded", "not_partner"];
    const BANNER_LINK_RE = /^(#[a-z][a-z0-9/_-]{0,40}(\?[a-z0-9=&_-]{0,60})?|https:\/\/[^\s"'<>]{4,300})$/i;
    const bannersAll = () => arr(settings().portal_banners);
    function bannersView(u) { need(u, isAdmin, "Only admins can manage client-area banners."); return bannersAll(); }
    function saveBanners(u, list) {
      need(u, isAdmin, "Only admins can manage client-area banners.");
      if (!Array.isArray(list)) throw new CrmError("Nothing to save.", 422);
      if (list.length > 10) throw new CrmError("Up to 10 banners.", 422);
      const out = list.map((b, i) => {
        const n = i + 1, title = clean(b && b.title, 80);
        if (!title) throw new CrmError(`Banner ${n}: enter a title.`, 422);
        const link = clean(b.link, 300);
        if (link && !BANNER_LINK_RE.test(link)) throw new CrmError(`Banner ${n}: the link must start with https:// or be a client-area page like #deposit.`, 422);
        const day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "";
        const starts = day(b.starts), ends = day(b.ends);
        if (starts && ends && ends < starts) throw new CrmError(`Banner ${n}: the end date is before the start date.`, 422);
        let image = String(b.image || "");
        if (image && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) throw new CrmError(`Banner ${n}: the picture must be a PNG, JPG or WebP.`, 422);
        if (image.length > 300000) throw new CrmError(`Banner ${n}: the picture must be under 200 KB.`, 422);
        return { id: clean(b.id, 24).replace(/[^a-z0-9_-]/gi, "") || ("b" + Date.now().toString(36) + i), title, text: clean(b.text, 180), cta: clean(b.cta, 30), link,
          style: BANNER_STYLES.includes(b.style) ? b.style : "navy", audience: BANNER_AUD.includes(b.audience) ? b.audience : "all", starts, ends, enabled: b.enabled !== false, image };
      });
      const s = settings(); s.portal_banners = out; store.put("settings", s);
      logSecurity(u, "portal_banners_saved", null, { detail: `Client-area banners saved: ${out.filter(b => b.enabled).length} of ${out.length} on` });
      return out;
    }
    function bannersFor(x, funded, partner) {
      const today = new Date().toISOString().slice(0, 10), k = (x.kyc || {}).status === "approved";
      return bannersAll().filter(b => b.enabled && (!b.starts || b.starts <= today) && (!b.ends || b.ends >= today) && ({
        all: true, not_verified: !k, verified_not_funded: k && !funded, not_funded: !funded, funded, not_partner: !partner }[b.audience] !== false))
        .map(b => ({ id: b.id, title: b.title, text: b.text, cta: b.cta, link: b.link, style: b.style, image: b.image ? "/api/portal/banner/" + b.id + "?v=" + b.image.length.toString(36) + b.image.slice(-6).replace(/[^A-Za-z0-9]/g, "") : "" }));
    }
    function bannerImage(id) { const b = bannersAll().find(z => z.id === id && z.image); if (!b) return null; const m = b.image.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/); return m ? { type: m[1], data: Buffer.from(m[2], "base64") } : null; }
    function portalSubmitKyc(c) {
      const x = clientOf(c), st = (x.kyc || {}).status || "none";
      if (st === "approved") throw new CrmError("Your documents are already approved.");
      if (st === "pending") return { kyc: x.kyc };
      const have = new Set(store.all("files").filter(z => z.client_id === x.id && z.review !== "rejected").map(z => z.kind));
      const missing = KYC_SUBMIT.filter(k => !have.has(k));
      if (missing.length) throw new CrmError("Add " + missing.map(k => ({ kyc_id: "your ID document", kyc_address: "a proof of address", kyc_selfie: "a selfie with your ID" })[k]).join(", ") + " first.", 422);
      x.kyc = { status: "pending", submitted_at: nowIso() }; store.put("clients", x);
      const l = leadOfClient(x);
      opsUsers(true).forEach(u => notify(u.id, `🪪 Documents to review: ${x.first_name} ${x.last_name}`, l ? l.id : null, "ops"));
      if (l) { activity(l, SYSTEM, "portal", { label: "Documents submitted for review" }); if (!(l.checklist || {}).docs_uploaded) { l.checklist = l.checklist || {}; l.checklist.docs_uploaded = { at: nowIso(), by: "client" }; } saveLead(l); fire("documents_uploaded", l); }
      return { kyc: x.kyc };
    }
    function portalUploadProblem(c, d = {}) {
      const x = clientOf(c), today = nowIso().slice(0, 10);
      x.upload_problems = (x.upload_problems || []).filter(p => p.at.slice(0, 10) === today);
      if (x.upload_problems.length >= 10) return { ok: true };
      const p = { at: nowIso(), kind: clean(d.kind, 30), reason: clean(d.reason, 200), type: clean(d.type, 60) || "unknown type", size: Math.round(Number(d.size) || 0) };
      x.upload_problems.push(p); store.put("clients", x);
      portalLog(x, `Document upload failed (${p.kind || "document"}, ${p.type}, ${Math.round(p.size / 1024)} KB): ${p.reason}`);
      return { ok: true };
    }
    function portalGetFile(c, id) { const x = clientOf(c), f = store.get("files", id); if (!f || f.client_id !== x.id) throw new CrmError("File not found.", 404); return { name: f.name, type: f.type, data: f.data }; }
    // Demo: only account types with an MT5 demo group set (MT5 connected); every type when accounts are opened by hand
    const clientDemoCfg = () => { const d = { balances: [1000, 3000, 5000, 10000], max: 10000, leverages: [50, 100, 200, 500, 1000, 2000], leverage_default: 500 }; return Object.assign(d, mt5Cfg().client_demo || {}); };
    const demoTypes = () => { const all = portalCfg().account_types; return mt5Mode() === "api" ? all.filter(t => t.mt5_demo_group) : all; };
    // One live account per type (e.g. one STP, one ECN) unless the back office allows one more for this client (Dec 31)
    const ACTIVE_ACC = ["requested", "creating", "open", "active"];
    const sameTypeBlocked = (x, typeId) => store.all("accounts").some(a => a.client_id === x.id && a.kind === "live" && a.type === typeId && ACTIVE_ACC.includes(a.status)) && !arr(x.allow_same_type).includes(typeId);
    function allowSameTypeAccount(u, clientId, typeId, on = true) {
      need(u, z => isOps(z) || isAdmin(z), "Only operations or an admin can allow another account.");
      const x = store.get("clients", clientId); if (!x) throw new CrmError("Client not found.", 404);
      const t = portalCfg().account_types.find(a => a.id === typeId); if (!t) throw new CrmError("Choose an account type.", 422, { type: "Required" });
      const s = new Set(arr(x.allow_same_type)); on ? s.add(t.id) : s.delete(t.id); x.allow_same_type = [...s]; store.put("clients", x);
      portalLog(x, on ? `Allowed to request one more ${t.name} account` : `No more ${t.name} accounts allowed`, { by: u });
      return { ok: true, allow_same_type: x.allow_same_type };
    }
    function portalRequestAccount(c, p = {}, internal) { // internal: Quick Start after the ID check (never from the client)
      const x = clientOf(c), cfg = portalCfg(), kind = p.kind === "demo" ? "demo" : "live";
      const t = cfg.account_types.find(a => a.id === p.type); if (!t) throw new CrmError("Choose an account type.", 422, { type: "Required" });
      if (kind === "demo" && !demoTypes().some(z => z.id === t.id)) throw new CrmError("A demo account isn't available for this account type. Choose another type.", 422, { type: "Invalid" });
      const ibGroup = kind === "live" ? ibGroupForType(x, t.id) : undefined;
      if (ibGroup === null) throw new CrmError("This account type isn't available for your account. Choose another type.", 422, { type: "Invalid" });
      if (!x.email_verified_at && !(internal === true && x.qs && x.phone_verified_at)) throw new CrmError("Verify your email first. We sent you a link.");
      if (kind === "live" && cfg.require_kyc_for_live && (x.kyc || {}).status !== "approved") throw new CrmError("Upload your documents first. A live account is opened once they're approved.");
      const mine = store.all("accounts").filter(a => a.client_id === x.id);
      if (mine.some(a => ["requested", "creating"].includes(a.status) && a.kind === kind && a.type === p.type)) throw new CrmError(`You already asked for a ${kind} ${t.name} account. We'll open it shortly.`);
      if (kind === "live" && sameTypeBlocked(x, t.id)) throw new CrmError(`You already have a live ${t.name} account. To open another ${t.name} account, please contact our support team.`, 422, { type: "Invalid" });
      if (mine.filter(a => ["requested", "creating"].includes(a.status)).length >= 2) throw new CrmError("You already have account requests waiting. We'll open them shortly.");
      if (mine.filter(a => a.kind === kind && !["rejected", "released"].includes(a.status)).length >= (kind === "demo" ? 3 : 5)) throw new CrmError("You've reached the maximum number of " + kind + " accounts.");
      const cd = clientDemoCfg(), demoApi = kind === "demo" && mt5Mode() === "api";
      const lev = Number(p.leverage) || (demoApi ? cd.leverage_default : defaultLeverage(t));
      if (demoApi ? !cd.leverages.map(Number).includes(lev) : (arr(t.leverages).length && !t.leverages.map(Number).includes(lev))) throw new CrmError("Choose a leverage.", 422, { leverage: "Required" });
      const demoBal = demoApi ? Number(p.demo_balance) : 0;
      if (demoApi && (!cd.balances.map(Number).includes(demoBal) || demoBal > cd.max)) throw new CrmError("Choose a practice balance.", 422, { demo_balance: "Required" });
      const cur = arr(t.currencies).includes(p.currency) ? p.currency : arr(t.currencies)[0] || "USD";
      const a = { id: newId("T"), client_id: x.id, lead_id: x.lead_id, kind, type: t.id, type_name: t.name, platform: "MT5", leverage: lev, currency: cur, status: "requested", login: "", server: "", group: "", demo_balance: demoApi ? demoBal : undefined, balance: kind === "demo" && mt5Mode() !== "api" ? Number(p.demo_balance) || 10000 : 0 /* api mode: MT5 holds the balance; we never fund demo accounts */, equity: null, balance_at: null, created_at: nowIso(), opened_at: null, opened_by: null, reject_reason: "" };
      if (ibGroup) a.ib_group = ibGroup;   // opens in the IB plan's group
      store.put("accounts", a);
      if (kind === "live" && arr(x.allow_same_type).includes(t.id) && mine.some(z => z.kind === "live" && z.type === t.id && ACTIVE_ACC.includes(z.status))) { x.allow_same_type = arr(x.allow_same_type).filter(z => z !== t.id); store.put("clients", x); } // one extra, used up
      portalLog(x, `Requested a ${kind} ${t.name} account (1:${lev}, ${cur})`);
      opsUsers().forEach(u => notify(u.id, `🏦 ${kind === "live" ? "Live" : "Demo"} account to open: ${x.first_name} ${x.last_name} · ${t.name}`, x.lead_id, "ops"));
      if (kind === "live") { const l = leadOfClient(x); if (l) fire("account_requested", l, { account_type: t.name, reference: a.id }); }
      return pubAccount(a);
    }
    function portalRevealPassword(c, accountId) {
      const x = clientOf(c), a = store.get("accounts", accountId); if (!a || a.client_id !== x.id) throw new CrmError("Account not found.", 404);
      if (!a.pw_once) throw new CrmError("The first password was already shown. Use “Forgot password” in MT5 or ask support to reset it.");
      const pw = a.pw_once; a.pw_once = null; a.pw_shown_at = nowIso(); store.put("accounts", a);
      portalLog(x, "Viewed the first MT5 password for " + a.login);
      return { login: a.login, server: a.server, password: pw };
    }
    /* ---------- client changes their own MT5 password (the server calls MT5 between these two steps) ---------- */
    // MT5's usual policy: 8–16 characters with lower case, upper case and a digit; printable characters, no spaces
    const mt5PwProblem = pw => { const p = String(pw || ""); if (p.length < 8 || p.length > 16) return "Use 8 to 16 characters."; if (!/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/\d/.test(p)) return "Use upper- and lower-case letters and at least one number."; if (!/^[\x21-\x7e]+$/.test(p)) return "Use letters, numbers and symbols only, without spaces."; return ""; };
    function portalMt5PasswordPrepare(c, accountId, d = {}) {
      const x = clientOf(c), a = store.get("accounts", accountId);
      if (!a || a.client_id !== x.id) throw new CrmError("Account not found.", 404);
      if (a.status !== "open" || !a.login) throw new CrmError("This account isn't open yet.");
      const now = nowMs(), hour = arr(x.mt5pw_fails).filter(t => now - Date.parse(t) < 3600e3);
      if (hour.length >= 5) throw new CrmError("Too many wrong passwords. Try again in an hour, or contact support.", 429);
      if (!x.password_hash || !opts.verifyPassword || !opts.verifyPassword(String(d.current || ""), x.password_hash)) {
        x.mt5pw_fails = hour.concat([nowIso()]); store.put("clients", x);
        throw new CrmError("Your client-area password is wrong.", 422, { current: "Wrong password" });
      }
      const bad = mt5PwProblem(d.password); if (bad) throw new CrmError(bad, 422, { password: bad });
      if (d.confirm !== undefined && String(d.confirm) !== String(d.password)) throw new CrmError("The two new passwords don't match.", 422, { confirm: "Doesn't match" });
      const recent = arr(a.pw_changes).filter(t => now - Date.parse(t) < 24 * 3600e3);
      if (recent.length && now - Date.parse(recent[recent.length - 1]) < 60e3) throw new CrmError("You just changed it. Wait a minute before changing it again.", 429);
      if (recent.length >= 5) throw new CrmError("The MT5 password was changed 5 times today. Try again tomorrow, or contact support.", 429);
      return { login: a.login, account_id: a.id };
    }
    // r = { ok, verified } from MT5, or { ok: false, error, status, permission, network, unverified, invalid }
    function portalMt5PasswordDone(c, accountId, r = {}) {
      const x = clientOf(c), a = store.get("accounts", accountId); if (!a || a.client_id !== x.id) throw new CrmError("Account not found.", 404);
      if (!r.ok) {
        portalLog(x, `MT5 password change for ${a.login} did not go through: ${String(r.error || "").slice(0, 160)}`);
        if (r.invalid) throw new CrmError("MT5 didn't accept this password. Use 8 to 16 characters with upper- and lower-case letters and a number.", 422, { password: "Not accepted by MT5" });
        if (r.network) throw new CrmError("MT5 couldn't be reached just now. Your password was not changed: try again in a few minutes.", 503);
        if (r.unverified) throw new CrmError("We couldn't confirm the change with MT5. Please contact support before using the new password.", 502);
        throw new CrmError("Changing the MT5 password online isn't available right now. Your password was not changed: please contact support.", 502);
      }
      const now = nowMs();
      a.pw_once = null; delete a.pw_mail; a.mt5_pw_changed_at = nowIso(); a.pw_changes = arr(a.pw_changes).filter(t => now - Date.parse(t) < 24 * 3600e3).concat([nowIso()]); store.put("accounts", a);
      x.mt5pw_fails = []; store.put("clients", x);
      portalLog(x, `Changed the MT5 password for ${a.login} in the client area${r.verified ? " (confirmed by MT5)" : ""}`);
      const l = leadOfClient(x);
      if (l) queueMessage(l, SYSTEM, { id: null, channel: "email", category: "transactional", name: "MT5 password changed",
        subject: "Your MT5 password was changed", preheader: "Security notice for account " + a.login,
        body: `Hi {{first_name}},\n\nThe password of your MT5 account ${a.login} (server ${a.server || "Absel Markets"}) was changed in the client area just now.\n\nIf this was you, there's nothing else to do: use the new password to log in to MetaTrader 5.\n\nIf it wasn't you, reply to this email or contact support straight away.\n\nThe {{company}} team` }, { transactional: true });
      return Object.assign(pubAccount(a), { verified: r.verified === true });
    }
    const liveAcc = (x, id) => { const a = store.get("accounts", id); if (!a || a.client_id !== x.id) throw new CrmError("Choose an account.", 422, { account_id: "Required" }); if (a.kind !== "live" || a.status !== "open") throw new CrmError("Choose an open live account."); return a; };
    // Held against the balance while a withdrawal or transfer is open (not once MT5 has already debited it: the synced balance shows that)
    const reserved = a => { const open = store.all("payments").filter(p => p.account_id === a.id && ["withdrawal", "transfer"].includes(p.type) && OPEN_PAY.includes(p.status)); if (!open.length) return 0;
      const idx = mt5Mode() === "api" && a.mt5_seen_at ? balanceDealIndex() : null; return sum(open.filter(p => !(idx && debitSeen(p, idx))).map(p => p.amount)); };
    function newPayment(x, type, d) {
      const p = Object.assign({ id: newId("P"), reference: (type === "deposit" ? "D" : type === "withdrawal" ? "W" : "X") + "-" + rand(6).toUpperCase(), client_id: x.id, lead_id: x.lead_id, type, status: "pending", currency: "USD", created_at: nowIso(), approvals: [], completed_at: null, completed_by: null, ext_reference: "", reject_reason: "", note: "" }, d);
      store.put("payments", p); return p;
    }
    function portalDeposit(c, d = {}) {
      const x = clientOf(c), cfg = portalCfg(), a = liveAcc(x, d.account_id), m = cfg.methods.find(z => z.id === d.method && z.deposit !== false && z.enabled !== false);
      if (!m) throw new CrmError("Choose a payment method.", 422, { method: "Required" });
      const amount = money2(d.amount), t = cfg.account_types.find(z => z.id === a.type) || {};
      const first = !store.all("payments").some(p => p.account_id === a.id && p.type === "deposit" && p.status === "completed");
      const min = Math.max(Number(m.min) || 0, first ? Number(t.min_deposit) || 0 : 0);
      if (!(amount > 0)) throw new CrmError("Enter the amount.", 422, { amount: "Required" });
      if (amount < min) throw new CrmError(`The minimum ${first ? "first " : ""}deposit is $${min}.`, 422, { amount: "Minimum $" + min });
      if (m.max && amount > Number(m.max)) throw new CrmError(`The maximum for ${m.name} is $${m.max}.`, 422, { amount: "Maximum $" + m.max });
      const fl = METHOD_FIELDS[m.kind] && METHOD_FIELDS[m.kind].deposit, payFields = fl ? checkFields(fl, d.fields) : null, fx = fxFor(m, amount, "deposit");
      let proof = null;
      if (d.proof && d.proof.data) {
        const data = String(d.proof.data); if (!FILE_RE.test(data) || data.length > 6.5e6) throw new CrmError("Upload the receipt as a JPG, PNG or PDF under 4 MB.");
        proof = { id: newId("F"), lead_id: x.lead_id, client_id: x.id, kind: "deposit_proof", name: clean(d.proof.name, 120) || "receipt", type: data.slice(5, data.indexOf(";")), size: Math.round(data.length * 0.75), data, created_by: "client", created_at: nowIso(), review: "n/a" };
        store.put("files", proof);
      }
      if (m.kind === "upi" && !proof) throw new CrmError("Upload the screenshot of your UPI payment.", 422, { proof: "Required" });
      const p = newPayment(x, "deposit", { account_id: a.id, method: m.id, method_kind: m.kind, method_name: m.name, amount, proof_file_id: proof ? proof.id : null, client_note: clean(d.note, 300), note: [payFields ? fieldsLine(fl, payFields) : "", clean(d.note, 300)].filter(Boolean).join(" · ").slice(0, 400), pay_fields: payFields, fx, first_deposit: first && !store.all("payments").some(q => q.client_id === x.id && q.type === "deposit" && q.status === "completed") });
      if (m.gateway === "cyrafa") { // card checkout needs a billing address; it's saved to the profile for next time
        const bAddr = clean((d.billing || {}).address1 || x.address, 200), bCity = clean((d.billing || {}).city || x.city, 80), bPost = clean((d.billing || {}).postcode || x.postcode, 20);
        if (!bAddr || !bCity) { store.remove("payments", p.id); if (proof) store.remove("files", proof.id); throw new CrmError("Enter your billing address and city for the card payment.", 422, { address1: bAddr ? "" : "Required", city: bCity ? "" : "Required" }); }
        if (bAddr !== x.address || bCity !== x.city || bPost !== (x.postcode || "")) { x.address = bAddr; x.city = bCity; x.postcode = bPost; store.put("clients", x); }
      }
      if (m.gateway) { // paid through a payment gateway: operations is only told once the money arrives
        p.gateway = { provider: m.gateway, wallet: m.gateway_wallet || "", status: "creating", created_at: nowIso() }; store.put("payments", p);
        portalLog(x, `Deposit ${p.reference} started: $${amount} by ${m.name} (${m.gateway})`);
        return clientPayment(p);
      }
      portalLog(x, `Deposit request ${p.reference}: $${amount} by ${m.name} to ${a.login}`);
      opsUsers().forEach(u => notify(u.id, `💵 Deposit to confirm: $${amount} · ${x.first_name} ${x.last_name} (${m.name})`, x.lead_id, "ops"));
      const l = leadOfClient(x); if (l && l.owner_id && p.first_deposit) notify(l.owner_id, `💵 ${x.first_name} sent a first deposit request: $${amount} by ${m.name}`, l.id, "win");
      if (l) fire("deposit_submitted", l, { amount: "$" + amount.toLocaleString(), method: m.name, reference: p.reference, account: a.login });
      return pubPayment(p);
    }

    /* ---------- payment gateways (B2BINPAY crypto, card providers): the server talks to the provider, the core keeps the state ---------- */
    const gwPay = id => { const p = store.get("payments", id); if (!p || !p.gateway) throw new CrmError("Payment not found.", 404); return p; };
    // After the provider created its invoice: address, payment page, expiry
    function gatewayAttach(id, info = {}) {
      const p = gwPay(id);
      Object.assign(p.gateway, { status: "waiting", ext_id: clean(info.ext_id, 80), address: clean(info.address, 200), network: clean(info.network, 40), currency: clean(info.currency, 20), payment_page: /^https:\/\//.test(info.payment_page || "") ? clean(info.payment_page, 1000) : "", expires_at: info.expires_at || null, target: info.target != null ? String(info.target) : String(p.amount), rate: info.rate || null, paid: "0", events: [] });
      store.put("payments", p); return clientPayment(p);
    }
    // A card attempt failed or ran out of time: one message per payment, after a wait (the automation's delay)
    function cardFailed(p) {
      const m = portalCfg().methods.find(z => z.id === p.method); if (!p.gateway || !(p.gateway.provider === "cyrafa" || (m && m.kind === "card"))) return;
      const x = store.get("clients", p.client_id), l = x && leadOfClient(x);
      if (l) fire("card_payment_failed", l, { once_key: p.id, payment_id: p.id, amount: "$" + Number(p.amount).toLocaleString(), method: p.method_name, reference: p.reference });
    }
    function gatewayFailed(id, reason) {
      const p = gwPay(id); p.gateway.status = "error"; p.gateway.error = clean(reason, 300);
      Object.assign(p, { status: "cancelled", reject_reason: "The payment service is unavailable. Please try again or choose another method.", completed_at: nowIso() }); store.put("payments", p); cardFailed(p); return pubPayment(p);
    }
    // Provider says something changed. state: waiting | partial | paid | expired | review ; amount = total received so far (in USD/USDT)
    function gatewayEvent(ref, ev = {}) {
      const p = store.all("payments").find(z => z.gateway && (z.id === ref || (ev.ext_id && z.gateway.ext_id === String(ev.ext_id))));
      if (!p) return { ok: false, reason: "unknown payment" };
      const g = p.gateway, x = store.get("clients", p.client_id), l = x && leadOfClient(x), paid = money2(ev.amount), prevState = g.status;
      const key = [ev.state, ev.amount, ev.txid, ev.transfer_status].join("|");
      if (arr(g.events).some(e => e.key === key)) return { ok: true, duplicate: true };              // providers retry callbacks
      g.events = arr(g.events).concat([{ key, at: nowIso(), state: ev.state, amount: paid, txid: clean(ev.txid, 140), transfer_status: ev.transfer_status, risk: ev.risk == null ? null : Number(ev.risk), note: clean(ev.note, 200) }]).slice(-30);
      if (ev.txid) g.txid = clean(ev.txid, 140); if (ev.risk != null) g.risk = Number(ev.risk); if (paid > 0) g.paid = String(paid);
      if (ev.amount_local) g.paid_local = String(ev.amount_local); if (ev.amount_after_fees) g.net_local = String(ev.amount_after_fees);
      if (["completed", "rejected"].includes(p.status)) { if (ev.state !== prevState) { g.status = ev.state === "paid" || ev.state === "partial" ? "review" : g.status; g.review = "Payment received after this request was closed: check and refund or credit by hand."; store.put("payments", p); opsUsers().forEach(u => notify(u.id, `⚠️ Late crypto payment on ${p.reference}: ${g.paid} received`, p.lead_id, "ops")); } else store.put("payments", p); return { ok: true }; }
      g.status = ev.state || g.status; g.updated_at = nowIso();
      if (ev.state === "paid" || (ev.state === "review" && paid > 0) || (ev.state === "partial" && paid > 0)) {
        if (p.status === "pending" || p.status === "cancelled") {
          if (p.status === "cancelled") { p.reject_reason = ""; p.completed_at = null; }
          p.status = ev.state === "paid" ? "paid" : "pending";
          if (ev.state !== "paid") g.review = ev.state === "partial" ? `Only ${paid} received of ${g.target}.` : clean(ev.note, 200) || "The payment service needs a decision (late, overpaid or AML check).";
          else g.review = "";
        }
        if (prevState !== ev.state) {
          if (ev.state === "paid") {
            portalLog(x, `Deposit ${p.reference}: ${paid} received${g.txid ? " (tx " + g.txid.slice(0, 12) + "…)" : ""}`);
            opsUsers().forEach(u => notify(u.id, `💰 Paid by ${p.method_name}: $${paid} · ${x ? x.first_name + " " + x.last_name : ""}. Credit MT5 and confirm`, p.lead_id, "ops"));
            if (l && l.owner_id && p.first_deposit) notify(l.owner_id, `💰 ${x.first_name} paid their first deposit: $${paid} by ${p.method_name}`, l.id, "win");
          } else opsUsers(true).forEach(u => notify(u.id, `⚠️ ${p.method_name} payment ${p.reference} needs a decision: ${g.review}`, p.lead_id, "ops"));
        }
      } else if (ev.state === "expired" && p.status === "pending" && !(Number(g.paid) > 0)) {
        Object.assign(p, { status: "cancelled", reject_reason: "No payment arrived before the payment window closed.", completed_at: nowIso() });
        portalLog(x, `Deposit ${p.reference}: payment window closed, nothing received`); cardFailed(p);
      } else if (ev.state === "failed" && p.status === "pending") {
        Object.assign(p, { status: "cancelled", reject_reason: "Card payment not completed" + (ev.note ? ": " + clean(ev.note, 160) : "") + ". You can try again.", completed_at: nowIso() });
        portalLog(x, `Deposit ${p.reference}: card payment failed${ev.note ? " (" + clean(ev.note, 160) + ")" : ""}`); cardFailed(p);
      }
      store.put("payments", p);
      return { ok: true, status: p.status, gateway: g.status };
    }
    // The client came back from the provider's page. Only a hint (redirects can be faked); the provider's notification decides.
    function portalGatewayReturn(c, id, result) {
      const x = clientOf(c), p = store.get("payments", id); if (!p || p.client_id !== x.id || !p.gateway) throw new CrmError("Payment not found.", 404);
      if (!p.gateway.returned) { p.gateway.returned = result === "success" ? "success" : "cancel"; p.gateway.returned_at = nowIso(); store.put("payments", p); }
      return clientPayment(p);
    }
    // Payments the client started but never paid: close them once the provider's window has passed.
    // A card payment whose client came back "successful" but without a notification (Cyrafa sends it once) goes to operations instead.
    function gatewayTick() {
      let n = 0; const now = nowMs();
      store.all("payments").filter(p => p.gateway && p.status === "pending" && !(Number(p.gateway.paid) > 0) && !p.gateway.review && Date.parse(p.gateway.expires_at || p.created_at) + (p.gateway.expires_at ? (p.gateway.provider === "cyrafa" ? 30 * 60e3 : 3600e3) : 48 * 3600e3) < now)
        .forEach(p => {
          if (p.gateway.provider === "cyrafa" && p.gateway.returned === "success") {
            p.gateway.status = "review"; p.gateway.review = "The client came back from a successful card payment but Cyrafa didn't notify us. Check the Cyrafa dashboard, then confirm or reject.";
            store.put("payments", p); opsUsers().forEach(u => notify(u.id, `⚠️ Card payment ${p.reference} needs checking in the Cyrafa dashboard`, p.lead_id, "ops")); return;
          }
          Object.assign(p, { status: "cancelled", reject_reason: p.gateway.provider === "cyrafa" ? "The card payment wasn't completed." : "No payment arrived before the payment window closed.", completed_at: nowIso() }); p.gateway.status = "expired"; store.put("payments", p); cardFailed(p); n++;
        });
      return n;
    }
    /* ---------- UPI, Offline and Local bank transfer: fields per method, USD → INR ----------
       Each of these methods asks the client for its own details (checked as typed and again here); they're saved on the request
       (pay_fields) and also as the usual one-line payout_details, so the existing checks keep working. Operations confirms a
       paid withdrawal with the UTR / receipt for its method (paid_fields). */
    const methodKind = p => p.method_kind || ((portalCfg().methods.find(m => m.id === p.method) || {}).kind) || "";
    const UPI_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
    const METHOD_FIELDS = {
      upi: { deposit: [{ k: "upi_id", label: "UPI ID you paid from", re: UPI_RE, ph: "name@okhdfc", req: true }, { k: "utr", label: "UTR / transaction ID", re: /^[A-Za-z0-9]{8,35}$/, ph: "e.g. 412345678901", req: true, upper: true }],
        withdraw: [{ k: "upi_id", label: "Your UPI ID", re: UPI_RE, ph: "name@okhdfc", req: true }],
        paid: [{ k: "utr", label: "UTR number", re: /^\d{12}$/, ph: "12 digits", req: true, inputmode: "numeric" }, { k: "paid_from", label: "Paid from (our UPI ID)", re: /^.{2,80}$/ }] },
      offline: { deposit: [{ k: "name", label: "Full name", re: /^.{2,80}$/, req: true }, { k: "phone", label: "Mobile number", re: /^[6-9]\d{9}$/, ph: "10 digits", req: true, inputmode: "numeric" }, { k: "city", label: "City", re: /^.{2,60}$/, req: true }, { k: "pincode", label: "Pincode", re: /^\d{6}$/, ph: "6 digits", req: true, inputmode: "numeric" }],
        withdraw: null, paid: [{ k: "handed_by", label: "Handed over by", re: /^.{2,80}$/, req: true }, { k: "receipt_no", label: "Receipt number", re: /^[A-Za-z0-9/-]{1,30}$/ }] },
      localbank: { withdraw: [{ k: "bank_name", label: "Bank name", re: /^.{2,80}$/, req: true }, { k: "ifsc", label: "IFSC code", re: /^[A-Z]{4}0[A-Z0-9]{6}$/, ph: "e.g. HDFC0001234", req: true, upper: true }, { k: "account_name", label: "Account holder name", re: /^.{2,80}$/, req: true },
          { k: "account_number", label: "Account number", re: /^\d{9,18}$/, req: true, inputmode: "numeric" }, { k: "account_number2", label: "Account number again", same: "account_number", req: true, inputmode: "numeric" }],
        paid: [{ k: "utr", label: "UTR / bank reference", re: /^[A-Za-z0-9]{6,22}$/, req: true, upper: true }, { k: "date", label: "Transfer date", re: /^\d{4}-\d{2}-\d{2}$/, req: true, date: true }] },
    };
    METHOD_FIELDS.offline.withdraw = METHOD_FIELDS.offline.deposit;
    const MT5_TAG = { upi: "UPI", localbank: "IMPS", offline: "CASH" };
    const publicFields = () => Object.fromEntries(Object.entries(METHOD_FIELDS).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([w]) => w !== "paid").map(([w, list]) => [w, arr(list).map(f => ({ k: f.k, label: f.label, ph: f.ph || "", req: !!f.req, inputmode: f.inputmode || "", upper: !!f.upper, same: f.same || "", re: f.re ? f.re.source : "" }))]))]));
    const paidFields = () => Object.fromEntries(Object.entries(METHOD_FIELDS).map(([k, v]) => [k, arr(v.paid).map(f => ({ k: f.k, label: f.label, ph: f.ph || "", req: !!f.req, inputmode: f.inputmode || "", upper: !!f.upper, date: !!f.date, re: f.re ? f.re.source : "" }))]));
    // checks the values for a method's fields; returns the clean values (confirm fields dropped)
    function checkFields(list, vals = {}, who = "") {
      const out = {};
      for (const f of arr(list)) {
        let v = clean(String(vals[f.k] == null ? "" : vals[f.k]).trim(), 120); if (f.upper) v = v.toUpperCase();
        if (f.inputmode === "numeric") v = v.replace(/[\s-]/g, "");
        if (!v) { if (f.req) { const lb = f.label.replace(/ \(optional\)/, ""); throw new CrmError(`Enter ${/^[A-Z][a-z]/.test(lb) ? lb[0].toLowerCase() + lb.slice(1) : lb}.`, 422, { [f.k]: "Required" }); } continue; }
        if (f.same) { if (v !== out[f.same]) throw new CrmError("The account numbers don't match.", 422, { [f.k]: "Doesn't match" }); continue; }
        if (f.re && !f.re.test(v)) throw new CrmError(`${f.label.replace(/ \(optional\)/, "")}: “${v}” doesn't look right${f.ph ? " (" + f.ph + ")" : ""}.`, 422, { [f.k]: "Check it" });
        out[f.k] = v;
      }
      return out;
    }
    const fieldsLine = (list, vals) => arr(list).filter(f => !f.same && vals[f.k]).map(f => `${f.label.replace(/ \(optional\)/, "")}: ${vals[f.k]}`).join(" · ");
    // the INR rate in force: manual, or the last market rate (refreshed hourly by the server); null if none yet
    function fxInr() {
      const f = portalCfg().fx || {}, base = f.mode === "manual" ? Number(f.manual_inr) || 0 : Number(f.auto_inr) || Number(f.manual_inr) || 0;
      if (!(base > 0)) return null;
      return { currency: "INR", base: Math.round(base * 10000) / 10000, deposit: Math.round(base * (1 + (Number(f.deposit_margin) || 0) / 100) * 100) / 100, withdraw: Math.round(base * (1 - (Number(f.withdraw_margin) || 0) / 100) * 100) / 100,
        at: f.mode === "manual" ? null : f.auto_at, source: f.mode === "manual" ? "manual" : f.auto_source || "market" };
    }
    function setFxAuto(rate, source) {
      const r = Number(rate); if (!(r > 10 && r < 1000)) return null;
      const s = settings(); s.portal.fx = Object.assign({ mode: "auto", manual_inr: 0, deposit_margin: 0, withdraw_margin: 0 }, s.portal.fx || {}, { auto_inr: Math.round(r * 10000) / 10000, auto_at: nowIso(), auto_source: clean(source, 60) });
      store.put("settings", s); return fxInr();
    }
    function fxFor(m, amount, side) {
      if (!m || m.currency !== "INR") return null; const r = fxInr(); if (!r) throw new CrmError(`${m.name} isn't available right now (no INR rate). Please try again later or choose another method.`);
      const rate = side === "deposit" ? r.deposit : r.withdraw; return { currency: "INR", rate, local_amount: Math.round(amount * rate * 100) / 100, at: nowIso(), source: r.source };
    }
    const gatewayPayments = () => store.all("payments").filter(p => p.gateway && ["pending", "paid"].includes(p.status) && p.gateway.ext_id).map(p => ({ id: p.id, ext_id: p.gateway.ext_id, provider: p.gateway.provider }));
    function portalWithdraw(c, d = {}) {
      const x = clientOf(c), cfg = portalCfg(), a = liveAcc(x, d.account_id), m = cfg.methods.find(z => z.id === d.method && z.withdraw !== false && z.enabled !== false);
      if ((x.kyc || {}).status !== "approved") throw new CrmError("Your documents must be approved before you can withdraw.");
      if (!m) throw new CrmError("Choose how you want to be paid.", 422, { method: "Required" });
      const amount = money2(d.amount); if (!(amount > 0)) throw new CrmError("Enter the amount.", 422, { amount: "Required" });
      if (a.balance_at && amount > money2((Number(a.balance) || 0) - reserved(a))) throw new CrmError(`The available balance on ${a.login} is $${money2((Number(a.balance) || 0) - reserved(a))}. Close open trades or lower the amount.`, 422, { amount: "Too high" });
      const fl = METHOD_FIELDS[m.kind] && METHOD_FIELDS[m.kind].withdraw, payFields = fl ? checkFields(fl, d.fields) : null;
      const details = payFields ? fieldsLine(fl, payFields) : clean(d.details, 400); if (!details) throw new CrmError("Enter where we should send the money.", 422, { details: "Required" });
      if (payFields && m.min && amount < Number(m.min)) throw new CrmError(`The minimum for ${m.name} is $${m.min}.`, 422, { amount: "Minimum $" + m.min }); // only for UPI / Offline / Local bank
      if (payFields && m.max && amount > Number(m.max)) throw new CrmError(`The maximum for ${m.name} is $${m.max}.`, 422, { amount: "Maximum $" + m.max });
      const fx = fxFor(m, amount, "withdraw");
      const p = newPayment(x, "withdrawal", { account_id: a.id, method: m.id, method_kind: m.kind, method_name: m.name, amount, payout_details: details, pay_fields: payFields, fx, note: clean(d.note, 300) });
      if (payFields) { x.last_payout = Object.assign({}, x.last_payout || {}, { [m.kind]: Object.fromEntries(Object.entries(payFields).filter(([k]) => k !== "account_number2")) }); store.put("clients", x); }
      portalLog(x, `Withdrawal request ${p.reference}: $${amount} from ${a.login} by ${m.name}`);
      opsUsers().forEach(u => notify(u.id, `💸 Withdrawal to check: $${amount} · ${x.first_name} ${x.last_name}`, x.lead_id, "ops"));
      { const l = leadOfClient(x); if (l) fire("withdrawal_requested", l, { amount: "$" + amount.toLocaleString(), method: m.name, reference: p.reference, account: a.login }); }
      const out = pubPayment(p); delete out.risk; // what the client gets back (the risk check below is staff-only)
      try { riskWithdrawal(p.id); } catch (e) { console.error("risk check:", e.message); } // the risk check runs at once; shown in the approval box
      return out;
    }
    function portalTransfer(c, d = {}) {
      const x = clientOf(c), a = liveAcc(x, d.account_id), b = liveAcc(x, d.to_account_id);
      if (a.id === b.id) throw new CrmError("Choose two different accounts.");
      const amount = money2(d.amount); if (!(amount > 0)) throw new CrmError("Enter the amount.", 422, { amount: "Required" });
      if (a.balance_at && amount > money2((Number(a.balance) || 0) - reserved(a))) throw new CrmError(`The available balance on ${a.login} is $${money2((Number(a.balance) || 0) - reserved(a))}.`, 422, { amount: "Too high" });
      const p = newPayment(x, "transfer", { account_id: a.id, to_account_id: b.id, amount });
      portalLog(x, `Transfer request ${p.reference}: $${amount} from ${a.login} to ${b.login}`);
      opsUsers().forEach(u => notify(u.id, `🔁 Transfer to do: $${amount} · ${x.first_name} ${x.last_name}`, x.lead_id, "ops"));
      return pubPayment(p);
    }
    function portalCancel(c, id) {
      const x = clientOf(c), p = store.get("payments", id); if (!p || p.client_id !== x.id) throw new CrmError("Not found.", 404);
      if (p.status !== "pending" || arr(p.approvals).length || (p.gateway && Number(p.gateway.paid) > 0)) throw new CrmError("This request is already being processed. Contact support to stop it.");
      p.status = "cancelled"; p.cancelled_by = "client"; p.completed_at = nowIso(); store.put("payments", p); portalLog(x, `Cancelled request ${p.reference}`);
      return pubPayment(p);
    }
    // Top of the deposit funnel: the client opened the deposit page (counted once per 30 minutes, last 60 kept)
    function portalTrack(c, ev) {
      const x = clientOf(c); if (ev !== "deposit_view") return { ok: true };
      const v = arr(x.deposit_views), last = v[v.length - 1];
      if (!last || nowMs() - Date.parse(last) > 30 * 60e3) { x.deposit_views = v.concat([nowIso()]).slice(-60); store.put("clients", x); }
      return { ok: true };
    }
    function portalHistory(c, f = {}) {
      const x = clientOf(c); let rows = store.all("payments").filter(p => p.client_id === x.id);
      if (f.type) rows = rows.filter(p => p.type === f.type); if (f.account_id) rows = rows.filter(p => p.account_id === f.account_id || p.to_account_id === f.account_id);
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300).map(clientPayment);
    }

    /* ---------- operations back office ---------- */
    const ibTag = id => { const pt = id && store.get("partners", id); return pt ? { id: pt.id, code: pt.code || "(applied)" } : null; };
    const clientRow = x => { const l = leadOfClient(x), accs = store.all("accounts").filter(a => a.client_id === x.id); return Object.assign(pubClient(x), { name: x.first_name + " " + x.last_name, owner_name: l ? userName(l.owner_id) : "", stage: l ? l.stage : "", reference: l ? l.reference : "", accounts_open: accs.filter(a => a.status === "open" && a.kind === "live").length, balance: sum(accs.filter(a => a.status === "open" && a.kind === "live").map(a => Number(a.balance) || 0)), deposits: sum(store.all("payments").filter(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed").map(p => p.amount)), ib: ibTag(x.partner_id), is_partner: (partnerOfClient(x.id) || {}).code || "", risk: riskOfClient(x.id), quick: x.qs ? { type_name: x.qs.type_name, leverage: x.qs.leverage, channel: x.qs.channel, kyc_sent_at: x.qs.kyc_sent_at || null, account_id: x.qs.account_id || null } : null }); };
    const canSeeClient = (u, x) => { if (isKyc(u)) return true; if (u.role === "partnerships" && (x.partner_id || partnerOfClient(x.id))) return true; const l = leadOfClient(x); return !!(l && canSee(u, l)); };
    function listClients(u, f = {}) {
      need(u, x => isKyc(x) || isSales(x));
      let rows = store.all("clients").filter(x => canSeeClient(u, x));
      const q = lc(f.q); if (q) rows = rows.filter(x => (x.first_name + " " + x.last_name + " " + x.email + " " + x.phone).toLowerCase().includes(q) || store.all("accounts").some(a => a.client_id === x.id && a.login === q));
      if (f.kyc) rows = rows.filter(x => (x.kyc || {}).status === f.kyc);
      if (f.funded === "yes") rows = rows.filter(x => store.all("payments").some(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed"));
      if (f.funded === "no") rows = rows.filter(x => !store.all("payments").some(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed"));
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 500).map(clientRow);
    }
    function getClient(u, id) {
      const x = store.get("clients", id); if (!x || !canSeeClient(u, x)) throw new CrmError("Client not found.", 404);
      return { client: Object.assign(clientRow(x), { allow_same_type: arr(x.allow_same_type) }), logins: isKyc(u) ? arr(x.logins).slice().reverse() : [], accounts: store.all("accounts").filter(a => a.client_id === x.id).map(a => Object.assign(pubAccount(a), { ib_rebate: accountRebate(a), ib_group: a.ib_group || null })), payments: store.all("payments").filter(p => p.client_id === x.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(pubPayment),
        docs: store.all("files").filter(f => f.client_id === x.id).map(f => ({ id: f.id, kind: f.kind, name: f.name, type: f.type, size: f.size, created_at: f.created_at, review: f.review || "" })), kyc_kinds: KYC_KINDS, can_ops: isOps(u), can_kyc: isKyc(u),
        verify: verifyInfo(u, x) };
    }
    // Email verification state for staff screens, with what this user may do about it
    const verifyInfo = (u, x) => ({ verified: !!x.email_verified_at, at: x.email_verified_at || null, by: x.email_verified_by ? userName(x.email_verified_by) : "", note: x.email_verified_note || "", sent_at: x.verify_sent_at || null,
      can_resend: !x.email_verified_at && x.status !== "closed" && canResendVerify(u, x), can_mark: !x.email_verified_at && isAdmin(u) });
    function getClientFile(u, id) { need(u, isKyc); const f = store.get("files", id); if (!f || !f.client_id) throw new CrmError("File not found.", 404); return Object.assign({}, f); }
    /* ---------- Reasons ops pick when they reject or block (Dec 29). The client gets the matching professional text;
       the CRM keeps the reason id. Reasons linked to the client's open risk alerts are listed first. forfeit: the bonus credit
       on that account is taken back (bonus credit only, never real balance). ---------- */
    const AGREEMENT = "our Client Agreement";
    const REASONS = {
      payment: [
        { id: "wd_third_party", types: ["withdrawal"], group: "Fix and request again", label: "Payout details not in the client's name", rules: ["M4"], text: "We couldn't process your withdrawal because the payment details are not in your name. For your security, withdrawals can only be paid to an account or wallet registered in your own name. Please update your payout details and submit a new request." },
        { id: "wd_kyc", types: ["withdrawal"], group: "Fix and request again", label: "KYC incomplete or needs re-check", rules: [], text: "Before we can release your withdrawal, we need to complete the verification of your account. Please check the Documents section of your client area and upload the requested documents." },
        { id: "wd_margin", types: ["withdrawal"], group: "Fix and request again", label: "Not enough free margin", rules: ["R2"], text: "Your withdrawal could not be processed because the requested amount is higher than the free margin available in your trading account. Please reduce the amount or close positions, then submit a new request." },
        { id: "wd_refund_method", types: ["withdrawal"], needsDeposit: true, group: "Fix and request again", label: "Must go back to the deposit method first", rules: ["M1"], text: "Under our anti-money-laundering policy, funds must first be returned to the original deposit method, up to the amount deposited. Please submit your withdrawal to your original deposit method." },
        { id: "wd_no_trading", types: ["withdrawal"], needsDeposit: true, group: "Fix and request again", label: "Deposit not used for trading", rules: ["M2"], text: "Your deposited funds have not yet been used for trading. Under our payment policy, funds deposited without trading activity may only be returned to the original payment method. Please contact our support team to arrange this." },
        // Joining bonus: profit is withdrawable (T&C). A withdrawal is rejected only for risk activity; then the bonus is removed and ops cancel the profits made that way.
        { id: "jb_multi", types: ["withdrawal"], group: "Joining bonus: risk found", label: "Several accounts or identities used to get the bonus", rules: ["L2", "L3", "B1"], bonusOnly: true, forfeit: true, profit: true, text: `Our review found that the welcome bonus was claimed through more than one account or identity linked to the same person or household. The bonus is limited to one per person under the bonus terms and ${AGREEMENT}, so the bonus and the profits made with it have been cancelled. Your own deposited funds, if any, remain available for withdrawal.` },
        { id: "jb_hedge", types: ["withdrawal"], group: "Joining bonus: risk found", label: "Hedging between accounts with the bonus", rules: ["L1"], bonusOnly: true, forfeit: true, profit: true, text: `Our review found opposite positions opened across linked accounts while using the welcome bonus. This is not permitted under the bonus terms and ${AGREEMENT}, so the bonus and the profits made with it have been cancelled. Your own deposited funds, if any, remain available for withdrawal.` },
        { id: "jb_oversize", types: ["withdrawal"], group: "Joining bonus: risk found", label: "Oversized, all-in or martingale trading with the bonus", rules: ["R5", "R1", "R4", "R3"], bonusOnly: true, forfeit: true, profit: true, text: `Our review found that the welcome bonus was used for oversized or all-in trading (for example very large positions or martingale-style doubling) designed to profit from the bonus credit without real risk. This is not permitted under the bonus terms, so the bonus and the profits made with it have been cancelled. Your own deposited funds, if any, remain available for withdrawal.` },
        { id: "jb_scalp", types: ["withdrawal"], group: "Joining bonus: risk found", label: "Scalping or high-frequency trading with the bonus", rules: ["P3", "P4"], bonusOnly: true, forfeit: true, profit: true, text: `Our review found scalping or high-frequency trading while using the welcome bonus, which the bonus terms do not allow. The bonus and the profits made with these trades have been cancelled. Your own deposited funds, if any, remain available for withdrawal.` },
        { id: "jb_toxic", types: ["withdrawal"], group: "Joining bonus: risk found", label: "Toxic flow or latency trading with the bonus", rules: ["P1"], bonusOnly: true, forfeit: true, profit: true, text: `Our review found trades that took advantage of price delays or platform latency while using the welcome bonus. This is not permitted under the bonus terms and ${AGREEMENT}, so the bonus and the profits made with these trades have been cancelled. Your own deposited funds, if any, remain available for withdrawal.` },
        { id: "jb_gap", types: ["withdrawal"], group: "Joining bonus: risk found", label: "Weekend gap or swap arbitrage with the bonus", rules: ["P5", "P8"], bonusOnly: true, forfeit: true, profit: true, text: `Our review found weekend-gap or swap arbitrage trading while using the welcome bonus, which the bonus terms do not allow. The bonus and the profits made with these trades have been cancelled. Your own deposited funds, if any, remain available for withdrawal.` },
        { id: "jb_negbal", types: ["withdrawal"], group: "Joining bonus: risk found", label: "Negative balance abuse with the bonus", rules: ["B2"], bonusOnly: true, forfeit: true, profit: true, text: `Our review found trading designed to take advantage of our negative balance protection while using the welcome bonus. This is not permitted under ${AGREEMENT}, so the bonus and the profits made with it have been cancelled. Your own deposited funds, if any, remain available for withdrawal.` },
        { id: "wd_bonus_terms", types: ["withdrawal"], notBonus: true, group: "Bonus or trading rules", label: "Bonus terms not met (bonus removed)", rules: ["B1", "S2"], forfeit: true, text: "Your withdrawal includes amounts linked to a promotional bonus whose conditions have not been met. In line with the bonus terms you accepted, the bonus credit has been removed from your account. You may request a withdrawal of your remaining balance." },
        { id: "wd_toxic", types: ["withdrawal"], notBonus: true, group: "Bonus or trading rules", label: "Trading against our terms: toxic flow, arbitrage, gap trading (bonus removed)", rules: ["P1", "P5", "P8"], forfeit: true, text: `Following a review of your trading activity, we found trades that do not comply with ${AGREEMENT}. Any promotional bonus credit has been removed and profits from these trades are adjusted in line with the agreement. Our team will contact you about your remaining balance.` },
        { id: "wd_scalping", types: ["withdrawal"], notBonus: true, group: "Bonus or trading rules", label: "Scalping or high-frequency trading not allowed (bonus removed)", rules: ["P3", "P4"], forfeit: true, text: `Your account shows trading activity that is not permitted on your account type under ${AGREEMENT}. Any promotional bonus credit has been removed and the related profits are adjusted. Please contact our support team if you would like to move to an account type that allows this trading style.` },
        { id: "wd_neg_balance", types: ["withdrawal"], notBonus: true, group: "Bonus or trading rules", label: "Negative balance abuse (bonus removed)", rules: ["B2"], forfeit: true, text: `Our review found trading activity designed to take advantage of our negative balance protection, which is not permitted under ${AGREEMENT}. Any promotional bonus credit has been removed and the related amounts are adjusted.` },
        { id: "wd_rebate", types: ["withdrawal"], group: "Bonus or trading rules", label: "Rebate abuse", rules: ["B3"], text: "Rebates linked to trades that do not meet our partner programme terms have been reversed. You may request a withdrawal of your remaining balance." },
        { id: "wd_hedging", types: ["withdrawal"], notBonus: true, group: "Bonus or trading rules", label: "Hedging across linked accounts (bonus removed)", rules: ["L1", "L2", "L3"], forfeit: true, text: `We found coordinated or opposite trading across linked accounts, which ${AGREEMENT} does not permit. Any promotional bonus credit has been removed and your account is under review. Our team will contact you.` },
        { id: "wd_security", types: ["withdrawal"], group: "On hold for review", label: "Security check: unusual sign-in", rules: ["S1"], text: "For your protection, we have stopped this withdrawal because we noticed unusual activity on your account. Please contact our support team to confirm your identity, then submit a new request." },
        { id: "wd_review", types: ["withdrawal"], group: "On hold for review", label: "Compliance review (large amount or unusual pattern)", rules: ["M1", "R3", "S2", "R5"], text: "Your withdrawal could not be completed while our compliance team carries out a standard review, which is part of our regulatory obligations. We may ask you for more information. You can submit a new request once the review is finished." },
        { id: "dp_not_received", types: ["deposit"], group: "Deposit", label: "Payment not received", rules: [], text: "We have not received this payment. If you have already paid, please reply with your payment receipt or transaction reference and we will check again." },
        { id: "dp_third_party", types: ["deposit"], group: "Deposit", label: "Paid from someone else's account", rules: ["M4"], text: "This payment was sent from an account that is not in your name. For your security, we only accept deposits from accounts in your own name. The payment will be returned to the sender." },
        { id: "dp_amount", types: ["deposit"], group: "Deposit", label: "Amount or reference doesn't match", rules: [], text: "The amount or reference of the payment we received doesn't match your request. Please reply with your payment receipt so we can match it correctly." },
      ],
      account: [
        { id: "ac_same_type", group: "Account request", label: "Already has an active account of this type (e.g. STP)", rules: [], text: "You already have an active account of this type. Please use your existing account, or contact our support team if you need a different account type." },
        { id: "ac_cent_closed", group: "Account request", label: "Cent accounts not accepted at the moment", rules: [], text: "We are not opening Cent accounts at the moment. Please choose another account type in your client area, or contact our support team for help choosing." },
        { id: "ac_type_unavailable", group: "Account request", label: "Account type not available in the client's country", rules: [], text: "This account type is not available in your country. Please choose another account type in your client area." },
        { id: "ac_leverage", group: "Account request", label: "Leverage not available", rules: [], text: "The leverage you selected is not available for this account. Please submit a new request with a lower leverage." },
        { id: "ac_kyc", group: "Account request", label: "KYC not approved yet", rules: [], text: "We can open your live account as soon as your identity verification is approved. Please complete the Documents section of your client area." },
        { id: "ac_limit", group: "Account request", label: "Maximum number of accounts reached", rules: [], text: "You have reached the maximum number of accounts allowed. Please contact our support team if you need another account." },
        { id: "ac_duplicate", group: "Account request", label: "Duplicate request", rules: [], text: "This request duplicates one you have already made. We will process the other request." },
        { id: "ac_linked", group: "Risk", label: "Linked to another client (multiple accounts)", rules: ["L2", "L3"], text: `Our records show this request is linked to another client's account, which ${AGREEMENT} does not allow. Please contact our support team.` },
      ],
      block: [
        { id: "bl_multi", group: "Restrict", label: "Multiple accounts or shared identity", rules: ["L2", "L3"], text: `Our records show that more than one account is linked to the same person or household, which ${AGREEMENT} does not allow. Your account has been restricted. Please contact our support team to keep one account and close the others.` },
        { id: "bl_hedging", group: "Restrict", label: "Hedging across linked accounts", rules: ["L1"], text: `We found coordinated opposite positions across linked accounts, which ${AGREEMENT} does not permit. Your account has been restricted while we complete our review.` },
        { id: "bl_security", group: "Restrict", label: "Security block (account takeover suspected)", rules: ["S1"], text: "We have temporarily locked your account to protect your funds after detecting suspicious activity. Please contact our support team to verify your identity and restore access." },
        { id: "bl_compliance", group: "Restrict", label: "Compliance review (documents or source of funds)", rules: ["M1", "M4", "S2"], text: "Your account has been temporarily restricted while our compliance team completes a review. We may ask you for additional documents. Please contact our support team if you have any questions." },
        { id: "bl_abuse", group: "Restrict", label: "Bonus or trading abuse", rules: ["B1", "B2", "B3", "P1", "P3", "P4", "P5", "P8"], text: `Following a review of your account, we found activity that does not comply with ${AGREEMENT}. Your account has been restricted while we complete our review. Our team will contact you.` },
        { id: "bl_close", group: "Close", label: "Terms breach: final closure", rules: [], text: `After review, we have decided to close your account in line with ${AGREEMENT}. Any remaining balance, excluding cancelled amounts, will be returned to your verified payment method.` },
        { id: "bl_client_request", group: "Close", label: "Client asked to close or pause the account", rules: [], text: "As you requested, your client area has been closed. Contact our support team at any time if you would like to reopen it." },
      ],
    };
    // rules that point at this client now: open risk alerts, plus the withdrawal's own risk results
    function relatedRules(x, p) {
      const s = new Set();
      if (x) store.all("risk_alerts").filter(a => a.client_id === x.id && ["new", "review", "confirmed"].includes(a.status)).forEach(a => s.add(a.rule));
      if (p && p.risk && Array.isArray(p.risk.results)) p.risk.results.filter(r => r.status === "alert").forEach(r => s.add(r.rule));
      return s;
    }
    function reasonsFor(kind, x, p) {
      const rel = relatedRules(x, p), type = p && p.type;
      // withdrawals: has the client deposited? is there joining-bonus credit? (bonus profit with no deposit → bonus reasons first, deposit-method reasons hidden)
      const deposited = x ? sum(store.all("payments").filter(z => z.client_id === x.id && z.type === "deposit" && z.status === "completed").map(z => Number(z.amount) || 0)) : 0;
      const bonusAcc = p && p.account_id ? bonusPool(p.account_id).length > 0 : false;
      const hadBonus = bonusAcc || (x && store.all("mt5_ops").some(o => o.client_id === x.id && o.campaign_id && o.status === "done" && o.direction !== "out"));
      const list = arr(REASONS[kind]).filter(r => !r.types || !type || r.types.includes(type)).filter(r => !(r.needsDeposit && type === "withdrawal" && deposited <= 0)).filter(r => !(r.bonusOnly && !hadBonus)).filter(r => !(r.notBonus && hadBonus))
        .map((r, i) => ({ id: r.id, group: r.group, label: r.label, text: r.text, forfeit: !!r.forfeit, profit: !!r.profit, rules: r.rules, related: r.rules.filter(z => rel.has(z)), i }));
      return list.sort((a, b) => (b.related.length ? 1 : 0) - (a.related.length ? 1 : 0) || a.i - b.i).map(({ i, ...r }) => r);
    }
    function reasonPick(kind, id, note) {
      const r = arr(REASONS[kind]).find(z => z.id === id); if (!r) throw new CrmError("Choose a reason.", 422, { reason: "Required" });
      const n = clean(note, 400); return { id: r.id, label: r.label, forfeit: !!r.forfeit, profit: !!r.profit, text: r.text + (n ? "\n\n" + n : "") };
    }
    function reasonCatalog(u, kind, clientId, paymentId) {
      need(u, x => isOps(x) || isKyc(x));
      const x = clientId ? store.get("clients", clientId) : null, p = paymentId ? store.get("payments", paymentId) : null;
      return { kind, reasons: reasonsFor(kind, x || (p && store.get("clients", p.client_id)), p) };
    }
    // Joining bonus rejected for risk: after the bonus credit is removed, bring the account's balance to what the client paid in (0 if they never
    // deposited): profit made with the bonus out, or a negative balance back up to 0. Balance is the client's money, so this waits for two admins
    // in MT5 money (as every balance change does); with the MT5 money switch off it becomes a to-do for MT5 Manager.
    function bonusZeroOut(p, why, u) {
      const a = store.get("accounts", p.account_id); if (!a || a.kind !== "live" || !loginOk(a.login)) return null;
      const admins = store.all("users").filter(z => z.active !== false && z.role === "admin");
      if (!a.balance_at) { admins.concat(opsUsers()).filter((z, i, s) => s.findIndex(y => y.id === z.id) === i).forEach(z => notify(z.id, `✂️ ${p.reference} rejected (${why}): bring ${a.login} to the client's own funds (0 if no deposit). Cancel the bonus profit or fix a negative balance in MT5 money`, p.lead_id, "ops")); return null; }
      const pays = store.all("payments").filter(z => z.account_id === a.id && z.status === "completed");
      const own = money2(sum(pays.filter(z => z.type === "deposit").map(z => Number(z.amount) || 0)) - sum(pays.filter(z => z.type === "withdrawal").map(z => Number(z.amount) || 0)));
      const bal = money2(Number(a.balance) || 0), keep = money2(Math.max(0, Math.min(bal, own)));
      const dir = bal < -0.004 ? "in" : bal - keep >= 0.01 ? "out" : null; if (!dir) return null;
      const amount = dir === "in" ? money2(-bal) : money2(bal - keep), id = newId("MO");
      const floating = a.equity != null && Math.abs(Number(a.equity) - bal - (Number(a.credit) || 0)) > 1;
      const reason = (dir === "in" ? `Negative balance set to 0 after the bonus was removed` : `Profit made with the joining bonus cancelled (balance to $${keep}${own > 0 ? ", the client's own funds" : ""})`) + `: withdrawal ${p.reference} rejected (${why})${floating ? ". OPEN POSITIONS: close them first, then check the amount" : ""}`;
      const op = { id, kind: "money", command: "trade/balance", account_id: a.id, client_id: a.client_id, login: a.login, type: "balance", direction: dir, amount, signed: dir === "out" ? -amount : amount,
        comment: (dir === "in" ? "NEGFIX " : "BONUSPROFIT ") + id, reason: reason.slice(0, 300), tell_client: false, payment_id: null, bonus_profit_cut: true, wd_payment_id: p.id, approvals: [],
        status: mt5Money() ? "awaiting_approval" : "manual", attempt: 1, by: u ? u.id : SYSTEM.id, request: { login: a.login, type: "balance", amount: dir === "out" ? -amount : amount }, created_at: nowIso(), finished_at: null };
      store.put("mt5_ops", op);
      const x = store.get("clients", a.client_id), label = dir === "in" ? "Negative balance back to 0" : "Bonus profit cancelled";
      if (x) portalLog(x, `${label}: ${dir === "in" ? "+" : "−"}$${amount} on ${a.login} (withdrawal ${p.reference} rejected: ${why}), ${op.status === "manual" ? "to do in MT5 Manager" : "waiting for two admins"}`, { by: u || SYSTEM });
      (op.status === "manual" ? admins.concat(opsUsers()).filter((z, i, s) => s.findIndex(y => y.id === z.id) === i) : admins).forEach(z => notify(z.id, op.status === "manual" ? `✂️ ${label}: ${dir === "in" ? "+" : "−"}$${amount} balance on ${a.login} in MT5 Manager (withdrawal ${p.reference} rejected), then mark it done in MT5 money` : `✍️ Approve in MT5 money: ${label.toLowerCase()} ${dir === "in" ? "+" : "−"}$${amount} on ${a.login} (withdrawal ${p.reference} rejected)${floating ? " · open positions" : ""}`, p.lead_id, "ops"));
      return op;
    }
    // Withdrawal rejected for breaking bonus or trading rules: take back the bonus credit still on that account (bonus credit only)
    function bonusForfeit(p, why, u) {
      const a = store.get("accounts", p.account_id); if (!a || a.kind !== "live" || !loginOk(a.login)) return null;
      if (store.all("mt5_ops").some(o => o.bonus_back && o.account_id === a.id && ["queued", "sending", "manual", "unknown"].includes(o.status))) return null; // one at a time
      let from = bonusPool(a.id).map(g => ({ op_id: g.op.id, campaign_id: g.op.campaign_id, amount: g.left, kind: g.kind }));
      if (!from.length) return null;
      if (a.credit != null && Number(a.credit) >= 0) { let room = money2(Number(a.credit) || 0); from = from.map(f => { const t = money2(Math.min(f.amount, room)); room = money2(room - t); return Object.assign(f, { amount: t }); }).filter(f => f.amount >= 0.01); }
      const amt = money2(sum(from.map(f => f.amount))); if (!(amt >= 0.01)) return null;
      const names = [...new Set(from.map(f => (campaignsAll().find(c => c.id === f.campaign_id) || {}).name).filter(Boolean))].join(", ");
      const id = newId("MO"), op = { id, kind: "money", command: "trade/balance", account_id: a.id, client_id: a.client_id, login: a.login, type: "credit", direction: "out", amount: amt, signed: -amt,
        comment: "BONUSOFF " + id, reason: `Bonus credit removed: withdrawal ${p.reference} rejected (${why})${names ? ": " + names : ""}`.slice(0, 300), tell_client: false, payment_id: null, bonus_back: true, forfeit: true, wd_payment_id: p.id,
        from_campaigns: [...new Set(from.map(f => f.campaign_id))], from: from.map(({ op_id, campaign_id, amount }) => ({ op_id, campaign_id, amount })), approvals: [], status: mt5Money() ? "queued" : "manual", attempt: 1, by: u ? u.id : SYSTEM.id,
        request: { login: a.login, type: "credit", amount: -amt }, created_at: nowIso() };
      store.put("mt5_ops", op);
      const x = store.get("clients", a.client_id); if (x) portalLog(x, `Bonus credit $${amt} removed (withdrawal ${p.reference} rejected: ${why}) ${op.status === "queued" ? ": being removed in MT5" : ": to remove in MT5 Manager"}`, { by: u || SYSTEM });
      if (op.status === "manual") opsUsers().forEach(z => notify(z.id, `✂️ Remove $${amt} bonus credit on ${a.login} in MT5 Manager (withdrawal ${p.reference} rejected), then mark it done in MT5 money`, a.lead_id, "ops"));
      return op;
    }

    function setClientStatus(u, id, status, reason) {
      need(u, isOps, "Only operations can block or unblock clients.");
      const x = store.get("clients", id); if (!x) throw new CrmError("Client not found.", 404);
      if (!["active", "blocked"].includes(status)) throw new CrmError("Unknown status.");
      const pick = status === "blocked" && reason && typeof reason === "object" && reason.reason_id ? reasonPick("block", reason.reason_id, reason.note) : null;
      const internal = pick ? pick.label + (reason.internal ? " · " + clean(reason.internal, 200) : "") : clean(typeof reason === "object" ? (reason && reason.internal) : reason, 200);
      x.status = status; x.session_ver = (x.session_ver || 0) + 1; if (status === "active") { x.locked_until = null; x.failed_logins = 0; }
      if (pick) x.block_reason = { id: pick.id, label: pick.label, at: nowIso(), by: u.id }; else if (status === "active") x.block_reason = null;
      store.put("clients", x); portalLog(x, status === "blocked" ? "Client area blocked: " + internal : "Client area unblocked", { by: u });
      if (pick) clientMail(x, "tpl_portal_restricted", { reason: pick.text });
      return clientRow(x);
    }
    function listKyc(u, f = {}) {
      need(u, isKyc);
      const st = f.status || "pending";
      const quick = x => (x.kyc || {}).quick && x.qs ? 0 : 1; // Quick Start customers wait on screen: first
      return store.all("clients").filter(x => ((x.kyc || {}).status || "none") === st).sort((a, b) => quick(a) - quick(b) || String((a.kyc || {}).submitted_at || a.created_at).localeCompare(String((b.kyc || {}).submitted_at || b.created_at))).slice(0, 300)
        .map(x => Object.assign(clientRow(x), { docs: store.all("files").filter(z => z.client_id === x.id && z.kind.startsWith("kyc")).map(z => ({ id: z.id, kind: z.kind, name: z.name, type: z.type, review: z.review })), waiting_h: (x.kyc || {}).submitted_at ? Math.round((nowMs() - Date.parse(x.kyc.submitted_at)) / 36e5 * 10) / 10 : null }));
    }
    function decideKyc(u, id, decision, reason) {
      need(u, isKyc, "Only compliance or operations can review documents.");
      const x = store.get("clients", id); if (!x) throw new CrmError("Client not found.", 404);
      if (!["approved", "rejected", "resubmit"].includes(decision)) throw new CrmError("Unknown decision.");
      const why = clean(reason, 300); if (decision !== "approved" && !why) throw new CrmError("Tell the client what's wrong.", 422, { reason: "Required" });
      x.kyc = Object.assign({}, x.kyc, { status: decision, decided_at: nowIso(), decided_by: u.id, reason: why }); store.put("clients", x);
      store.all("files").filter(f => f.client_id === x.id && f.kind.startsWith("kyc") && f.review === "pending").forEach(f => { f.review = decision === "approved" ? "approved" : "rejected"; store.put("files", f); });
      const l = leadOfClient(x);
      if (l) {
        activity(l, u, "portal", { label: decision === "approved" ? "KYC approved" : "KYC " + (decision === "rejected" ? "rejected" : "needs new documents") + ": " + why });
        if (decision === "approved") { l.checklist = l.checklist || {}; l.checklist.kyc_approved = { at: nowIso(), by: u.id }; l.checklist.docs_uploaded = l.checklist.docs_uploaded || { at: nowIso(), by: "client" }; }
        let from = false; if (decision === "approved" && OPEN.has(l.stage) && STAGE_IDX[l.stage] < STAGE_IDX.kyc) from = setStage(l, Object.assign({}, u, { role: "system" }), "kyc", {});
        saveLead(l); if (from !== false) fire("stage_changed", l, { from, to: "kyc" });
        fire(decision === "approved" ? "kyc_approved" : "kyc_rejected", l, { reason: why });
        if (l.owner_id) notify(l.owner_id, decision === "approved" ? `✅ KYC approved for ${x.first_name} ${x.last_name}. Time for the first deposit` : `KYC ${decision} for ${x.first_name}: ${why}`, l.id, decision === "approved" ? "win" : "warn");
      }
      clientMail(x, decision === "approved" ? "tpl_portal_kyc_ok" : "tpl_portal_kyc_fix", { reason: why });
      return clientRow(x);
    }
    function listAccountRequests(u, f = {}) {
      need(u, x => isOps(x) || isKyc(x));
      let rows = store.all("accounts"); if (f.status) rows = rows.filter(a => a.status === f.status || (f.status === "requested" && a.status === "creating")); if (f.kind) rows = rows.filter(a => a.kind === f.kind);
      if (f.q) { const q = lc(f.q); rows = rows.filter(a => a.login.includes(q) || (() => { const x = store.get("clients", a.client_id); return x && (x.first_name + " " + x.last_name + " " + x.email).toLowerCase().includes(q); })()); }
      return rows.sort((a, b) => (f.status === "requested" ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at))).slice(0, 500).map(a => { const x = store.get("clients", a.client_id); return Object.assign(pubAccount(a), { duplicate: a.status === "requested" ? dupAccountFor(a) : "", spare_next: a.status === "requested" && a.kind === "live" ? (spareLogins()[0] || {}).login || "" : "", client: x ? { id: x.id, name: x.first_name + " " + x.last_name, email: x.email, country: x.country, kyc: (x.kyc || {}).status || "none" } : null, opened_by_name: a.opened_by ? userName(a.opened_by) : "", waiting_h: a.status === "requested" ? Math.round((nowMs() - Date.parse(a.created_at)) / 36e5 * 10) / 10 : null }); });
    }
    function openAccount(u, id, d = {}) {
      need(u, isOps, "Only operations can open accounts.");
      const a = store.get("accounts", id); if (!a) throw new CrmError("Account not found.", 404);
      if (a.status !== "requested") throw new CrmError("This request was already handled.");
      const login = digits(d.login).slice(0, 12); if (login.length < 4) throw new CrmError("Enter the MT5 login.", 422, { login: "Required" });
      if (store.all("accounts").some(z => z.login === login && z.id !== a.id && z.status !== "rejected")) throw new CrmError("That login is already linked to another account.", 422, { login: "Already used" });
      const pw = String(d.password || "").slice(0, 60);
      Object.assign(a, { status: "open", login, server: clean(d.server, 60) || portalCfg().default_server, group: clean(d.group, 80), leverage: Number(d.leverage) || a.leverage, opened_at: nowIso(), opened_by: u.id, pw_once: pw || null, pw_set_at: pw ? nowIso() : null });
      if (d.pw_checked !== undefined) a.pw_verified = d.pw_checked;
      store.put("accounts", a);
      return accountOpened(u, a, { mail: true });
    }
    // After an account is open (recorded by hand, created in MT5, or linked from MT5): lead stage, demo record, owner told, client emailed
    function accountOpened(u, a, o = {}) {
      const login = a.login, x = store.get("clients", a.client_id), l = leadOfClient(x);
      if (l) {
        if (a.kind === "live") {
          l.checklist = l.checklist || {}; if (!l.account_id) l.account_id = login; l.checklist.account_opened = l.checklist.account_opened || { at: nowIso(), by: u.id, value: login };
          let from = false; if (OPEN.has(l.stage) && STAGE_IDX[l.stage] < STAGE_IDX.registered) from = setStage(l, Object.assign({}, u, { role: "system" }), "registered", { account_id: login });
          activity(l, u, "portal", { label: `Live ${a.type_name} account opened: ${login}` }); saveLead(l); if (from !== false) fire("stage_changed", l, { from, to: "registered" });
          if (o.mail) fire("account_opened", l, { login, server: a.server, account_type: a.type_name, account: login });
        } else {
          l.demo = Object.assign({}, l.demo); if (!l.demo.given_at) { Object.assign(l.demo, { login, server: a.server, platform: "MT5", given_at: nowIso(), given_by: u.id }); l.reached = l.reached || {}; l.reached.demo = l.reached.demo || nowIso(); }
          activity(l, u, "demo", { action: "give", label: "Demo account opened from the client area", login }); saveLead(l); fire("demo_given", l);
        }
        if (l.owner_id) notify(l.owner_id, `${a.kind === "live" ? "🏦 Live" : "Demo"} account ${login} opened for ${x.first_name} ${x.last_name}`, l.id, "portal");
      }
      if (o.mail) {
        const withPw = portalCfg().email_mt5_password !== false && !!a.pw_once;
        const m = a.kind === "demo" && a.demo_balance != null && store.get("templates", "tpl_portal_demo") && store.get("templates", "tpl_portal_demo").active !== false
          ? clientMail(x, "tpl_portal_demo", { login, server: a.server, account_type: a.type_name + " (demo)", leverage: String(a.leverage || ""), balance: Number(a.demo_funded || a.balance || 0).toLocaleString("en-US"), days: String(demoDays()) }, withPw ? { pw_account: a.id } : null)
          : clientMail(x, "tpl_portal_account", { login, server: a.server, account_type: a.type_name + (a.kind === "demo" ? " (demo)" : "") }, withPw ? { pw_account: a.id } : null);
        if (m && withPw && m.status === "queued") { a.pw_mail = a.pw_once; store.put("accounts", a); }
      }
      try { bonusClaimsFor(a); } catch (e) { console.error("Joining bonus:", e.message); }
      return pubAccount(a);
    }
    function rejectAccount(u, id, reason) {
      need(u, isOps); const a = store.get("accounts", id); if (!a || a.status !== "requested") throw new CrmError("Nothing to reject.");
      const pick = reason && typeof reason === "object" && reason.reason_id ? reasonPick("account", reason.reason_id, reason.note) : null;
      const why = pick ? pick.text : clean(typeof reason === "object" ? reason && reason.reason : reason, 600); if (!why) throw new CrmError("Tell the client why.", 422, { reason: "Required" });
      a.status = "rejected"; a.reject_reason = why; if (pick) a.reject_reason_id = pick.id; a.opened_by = u.id; a.opened_at = nowIso(); store.put("accounts", a);
      const x = store.get("clients", a.client_id); portalLog(x, "Account request declined: " + why, { by: u }); clientMail(x, "tpl_portal_declined", { reason: why, reference: a.type_name + " account" });
      { const l = leadOfClient(x); if (l) fire("request_declined", l, { reason: why, reference: a.type_name + " account" }); }
      return pubAccount(a);
    }
    /* Operations or an admin changes a client's MT5 password IN MT5 (the server calls MT5 between these two steps) */
    function staffMt5PasswordPrepare(u, id, password) {
      need(u, isOps, "Only operations or an admin can change an MT5 password.");
      const a = store.get("accounts", id); if (!a || a.status !== "open" || !a.login) throw new CrmError("This account isn't open in MT5.", 404);
      const bad = mt5PwProblem(password); if (bad) throw new CrmError(bad, 422, { password: bad });
      const last = arr(a.pw_changes).slice(-1)[0]; if (last && nowMs() - Date.parse(last) < 60e3) throw new CrmError("This password was changed less than a minute ago. Wait a minute before changing it again.", 429);
      return { login: a.login };
    }
    // r = { ok, verified } from MT5, or { ok: false, error }. o.show_client: the client can view the new password once in the client area
    function staffMt5PasswordDone(u, id, r = {}, password, o = {}) {
      need(u, isOps); const a = store.get("accounts", id); if (!a) throw new CrmError("Account not found.", 404);
      const x = store.get("clients", a.client_id);
      if (!r.ok) { if (x) portalLog(x, `MT5 password change for ${a.login} by ${userName(u.id)} did not go through: ${String(r.error || "").slice(0, 160)}`, { by: u }); throw new CrmError("MT5 did not change the password, nothing was saved. MT5 said: " + String(r.error || "no answer").slice(0, 300), 502); }
      const now = nowMs();
      delete a.pw_mail; a.pw_once = o.show_client ? String(password) : null; a.pw_set_at = o.show_client ? nowIso() : a.pw_set_at; a.mt5_pw_changed_at = nowIso();
      a.pw_changes = arr(a.pw_changes).filter(t => now - Date.parse(t) < 24 * 3600e3).concat([nowIso()]); store.put("accounts", a);
      if (x) portalLog(x, `MT5 password for ${a.login} changed in MT5 by ${userName(u.id)}${r.verified ? " (confirmed by MT5)" : ""}${o.show_client ? "; the client can view it once in the client area" : ""}`, { by: u });
      logSecurity(u, "mt5_password_changed", null, { username: String(a.login) });
      const l = x && leadOfClient(x);
      if (l) queueMessage(l, u, { id: null, channel: "email", category: "transactional", name: "MT5 password changed",
        subject: "Your MT5 password was changed", preheader: "Security notice for account " + a.login,
        body: `Hi {{first_name}},\n\nThe password of your MT5 account ${a.login} (server ${a.server || "Absel Markets"}) was changed by our team just now.${o.show_client ? "\n\nYou can see the new password once in the client area: Accounts → Show my MT5 password." : "\n\nYour account manager will give you the new password."}\n\nIf you didn't ask for this, reply to this email or contact support straight away.\n\nThe {{company}} team` }, { transactional: true });
      return Object.assign(pubAccount(a), { verified: r.verified === true });
    }
    function setAccountPassword(u, id, password) {
      need(u, isOps); const a = store.get("accounts", id); if (!a || a.status !== "open") throw new CrmError("Account not found.", 404);
      a.pw_once = String(password || "").slice(0, 60) || null; a.pw_set_at = nowIso(); store.put("accounts", a);
      const x = store.get("clients", a.client_id); portalLog(x, "New MT5 password ready for " + a.login + " (shown once in the client area)", { by: u });
      return pubAccount(a);
    }
    function updateAccount(u, id, d = {}) {
      need(u, isOps); const a = store.get("accounts", id); if (!a) throw new CrmError("Account not found.", 404);
      if (d.balance !== undefined) { a.balance = money2(d.balance); a.balance_at = nowIso(); }
      if (d.equity !== undefined) a.equity = money2(d.equity);
      if (d.leverage && Number(d.leverage) !== Number(a.leverage)) { const before = a.leverage; a.leverage = Number(d.leverage) || a.leverage; portalLog(store.get("clients", a.client_id), `Leverage on ${a.login} changed from 1:${before} to 1:${a.leverage} (recorded by operations)`, { by: u }); }
      if (d.group !== undefined) a.group = clean(d.group, 80);
      if (d.status === "closed" || d.status === "open") a.status = d.status;
      store.put("accounts", a); return pubAccount(a);
    }
    function listPayments(u, f = {}) {
      need(u, x => isOps(x) || isMgr(x));
      let rows = store.all("payments");
      if (f.type) rows = rows.filter(p => p.type === f.type);
      if (f.status === "open") rows = rows.filter(p => OPEN_PAY.includes(p.status)); else if (f.status) rows = rows.filter(p => p.status === f.status);
      if (f.client_id) rows = rows.filter(p => p.client_id === f.client_id);
      const lim = Number(settings().portal && settings().portal.second_approval_over) || portalCfg().second_approval_over;
      const idx = mt5Mode() === "api" ? balanceDealIndex() : null;
      return rows.sort((a, b) => (OPEN_PAY.includes(f.status) || f.status === "open" ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at))).slice(0, 500).map(p => {
        const x = store.get("clients", p.client_id), a = store.get("accounts", p.account_id);
        return Object.assign(pubPayment(p), { client: x ? { id: x.id, name: x.first_name + " " + x.last_name, email: x.email, kyc: (x.kyc || {}).status } : null, balance: a ? a.balance : null, balance_at: a ? a.balance_at : null,
          margin_free: a && a.margin_free != null ? a.margin_free : null, equity: a && a.equity != null ? a.equity : null, positions_open: a ? a.positions_open || 0 : 0, mt5_seen_at: a ? a.mt5_seen_at || null : null, // live from the MT5 sync (informational)
          needs_two: p.type === "withdrawal" && p.amount > lim, approvals_named: arr(p.approvals).map(z => ({ name: userName(z.by), at: z.at })), completed_by_name: p.completed_by ? userName(p.completed_by) : "",
          mt5_match: idx && OPEN_PAY.includes(p.status) ? payMatch(p, idx) : null, mt5_done: p.mt5 ? Object.assign({}, p.mt5, { by_name: userName(p.mt5.by) }) : null, waiting_h: OPEN_PAY.includes(p.status) ? Math.round((nowMs() - Date.parse(p.created_at)) / 36e5 * 10) / 10 : null });
      });
    }
    // Deposits: complete or reject. Withdrawals: approve (twice above the limit, by two people) → complete with the payment reference.
    function decidePayment(u, id, action, d = {}) {
      need(u, isOps, "Only operations can process client money.");
      const p = store.get("payments", id); if (!p) throw new CrmError("Request not found.", 404);
      if (!OPEN_PAY.includes(p.status)) throw new CrmError("This request was already " + p.status + ".");
      if (p.posting) { const po = store.get("mt5_ops", p.posting); if (po && ["sending", "unknown"].includes(po.status)) throw new CrmError(po.status === "unknown" ? "MT5 didn't confirm the money for this request. Use Check MT5 again (MT5 money) first." : "This request is being posted in MT5 right now."); }
      const x = store.get("clients", p.client_id), a = store.get("accounts", p.account_id), lim = portalCfg().second_approval_over;
      if (action === "reject") {
        const pick = d.reason_id ? reasonPick("payment", d.reason_id, d.note) : null;
        const why = pick ? pick.text : clean(d.reason, 600); if (!why) throw new CrmError("Tell the client why.", 422, { reason: "Required" });
        const m = payMatch(p); // money already moved in MT5 Manager for a request we now reject: operations must undo it there
        Object.assign(p, { status: "rejected", reject_reason: why, completed_at: nowIso(), completed_by: u.id }, pick ? { reject_reason_id: pick.id, reject_label: pick.label } : {}); store.put("payments", p); ibPayoutClosed(p, u);
        if (pick && pick.forfeit && p.type === "withdrawal") { const fo = bonusForfeit(p, pick.label, u); if (fo) p.bonus_forfeit_op = fo.id, store.put("payments", p); }
        if (pick && pick.profit && p.type === "withdrawal") { const zo = bonusZeroOut(p, pick.label, u); if (zo) p.bonus_zero_op = zo.id, store.put("payments", p); }
        portalLog(x, `${cap(p.type)} ${p.reference} rejected: ${why}`, { by: u }); clientMail(x, "tpl_portal_declined", { reason: why, reference: `${p.type} ${p.reference} ($${p.amount})` });
        { const l = leadOfClient(x); if (l) fire("request_declined", l, { reason: why, reference: `${p.type} ${p.reference} ($${p.amount})` }); }
        if (m && m.seen) opsUsers().forEach(z => notify(z.id, `⚠️ ${p.reference} was rejected, but MT5 already has ${m.legs.filter(l => l.deals.length).map(l => l.comment + " (deal #" + l.deals.map(d => d.ticket).join(", #") + ")").join(" and ")}. Reverse it in MT5 Manager`, p.lead_id, "ops"));
        return pubPayment(p);
      }
      if (action === "approve") {
        if (p.type !== "withdrawal" && p.type !== "ib_payout") throw new CrmError("Only withdrawals and partner payouts need approval. Use Complete.");
        if (arr(p.approvals).some(z => z.by === u.id)) throw new CrmError("You already approved this. A second person must approve it.");
        riskApprovalCheck(u, p, d); // High risk alerts on a withdrawal need a reason (not in trial mode)
        p.approvals = arr(p.approvals).concat([{ by: u.id, at: nowIso() }]);
        p.status = p.amount > lim && p.approvals.length < 2 ? "first_approved" : "approved"; store.put("payments", p);
        portalLog(x, `${p.type === "ib_payout" ? "Partner payout" : "Withdrawal"} ${p.reference} ${p.status === "approved" ? "approved" : "approved once (needs a second approval)"}`, { by: u });
        if (p.type === "ib_payout") { const pt = store.get("partners", (p.ib || {}).partner_id); if (pt) { ibAudit(pt, u, "payout_approved", null, { payment: p.reference, status: p.status }, ""); store.put("partners", pt); } }
        if (p.status === "approved" && p.type === "withdrawal" && clean(d.mt5_deal, 30)) { // debited by hand in MT5 Manager: link that deal (checked)
          let rec; try { rec = manualDeal(u, p, d.mt5_deal, p.amount); } catch (e) { p.approvals.pop(); p.status = p.approvals.length ? "first_approved" : "pending"; store.put("payments", p); throw e; }
          p.mt5 = Object.assign(rec, { posted: true }); p.mt5_debited = { ticket: rec.tickets[0], at: nowIso(), by_hand: true }; store.put("payments", p);
          try { bonusBackFor(p); } catch (e) { console.error("Bonus take-back:", e.message); }
          portalLog(x, `Withdrawal ${p.reference}: $${p.amount} debited by hand in MT5 Manager (deal #${rec.tickets[0]}). Waiting for the payout`, { by: u });
          return pubPayment(p);
        }
        if (p.status === "approved" && p.type === "withdrawal" && payPosts(p)) { const op = payPostOp(u, p, p.amount); return { posting: true, payment: pubPayment(p), op: opRequest(op) }; }
        if (p.status === "approved" && p.type === "ib_payout" && payPosts(p)) { const op = payPostOp(u, p, p.amount); return { posting: true, payment: pubPayment(p), op: opRequest(op) }; } // credited in MT5 now; paid when MT5 answers
        if (p.status === "first_approved") opsUsers().filter(z => z.id !== u.id).forEach(z => notify(z.id, `✍️ Second approval needed: ${p.type === "ib_payout" ? "partner payout" : "withdrawal"} $${p.amount} · ${x.first_name} ${x.last_name}`, x.lead_id, "ops"));
        return pubPayment(p);
      }
      if (action !== "complete") throw new CrmError("Unknown action.");
      if (["withdrawal", "ib_payout"].includes(p.type) && p.status !== "approved") throw new CrmError(p.amount > lim ? "Withdrawals over $" + lim + " need two approvals first." : "Approve the withdrawal first.");
      if (p.type === "deposit" && clean(d.mt5_deal, 30)) { // credited by hand in MT5 Manager: link that deal (checked) instead of posting
        const amt = d.amount !== undefined && d.amount !== "" ? money2(d.amount) : p.gateway && Number(p.gateway.paid) > 0 ? money2(p.gateway.paid) : p.amount;
        if (!(amt > 0)) throw new CrmError("Enter the amount received.", 422, { amount: "Required" });
        const rec = manualDeal(u, p, d.mt5_deal, amt); p.mt5 = rec; p.manual = { by: u.id, at: nowIso() };
        const given = clean(d.reference, 120) || (p.gateway ? clean(p.gateway.txid || p.gateway.ext_id, 120) : "");
        const l = leadOfClient(x); if (l) { activity(l, u, "portal", { label: `Deposit ${p.reference} confirmed: credited by hand in MT5 Manager (deal #${rec.tickets[0]})` }); saveLead(l); }
        return completePayment(u, p, amt, ["MT5 deal #" + rec.tickets[0], given].filter(Boolean).join(" · "), clean(d.note, 300));
      }
      if (p.type === "ib_payout" && !clean(d.mt5_deal, 30) && !clean(d.mt5_ticket, 60) && payPosts(p)) { const op = payPostOp(u, p, p.amount); return { posting: true, payment: pubPayment(p), op: opRequest(op) }; }
      if (p.type === "deposit" && payPosts(p)) { // credit it in MT5 now; the request completes when MT5 answers with the deal
        const amt0 = d.amount !== undefined && d.amount !== "" ? money2(d.amount) : p.gateway && Number(p.gateway.paid) > 0 ? money2(p.gateway.paid) : p.amount;
        if (!(amt0 > 0)) throw new CrmError("Enter the amount received.", 422, { amount: "Required" });
        const given = clean(d.reference, 120) || (p.gateway ? clean(p.gateway.txid || p.gateway.ext_id, 120) : "");
        if (!given) throw new CrmError("Enter the payment or back-office reference.", 422, { reference: "Required" });
        const op = payPostOp(u, p, amt0, { reference: given, note: clean(d.note, 300) });
        return { posting: true, payment: pubPayment(p), op: opRequest(op) };
      }
      // api mode: the money was moved by hand in MT5 Manager; confirm the matched MT5 deal, or say why there is none (logged)
      // a debit we posted ourselves is matched by its own ticket (the sync may not have read the deal yet)
      const byHand = !(p.mt5 && p.mt5.posted) && p.type === "withdrawal" && clean(d.mt5_deal, 30) ? manualDeal(u, p, d.mt5_deal, p.amount) : null;
      const mt = p.mt5 && p.mt5.posted ? { matched: true, tickets: p.mt5.tickets, amount: p.amount, record: p.mt5 } : byHand ? { matched: true, tickets: byHand.tickets, amount: p.amount, record: byHand } : mt5Confirm(u, p, d);
      const pays = ["withdrawal", "ib_payout"].includes(p.type) && !(p.type === "ib_payout" && p.method === "mt5"); // the client is paid outside MT5 (bank or USDT)
      const amt = mt && mt.matched && p.type !== "transfer" ? mt.amount : ["withdrawal", "ib_payout"].includes(p.type) ? p.amount : d.amount !== undefined && d.amount !== "" ? money2(d.amount) : p.gateway && Number(p.gateway.paid) > 0 ? money2(p.gateway.paid) : p.amount; if (!(amt > 0)) throw new CrmError("Enter the amount.", 422, { amount: "Required" });
      const deal = mt && mt.matched ? "MT5 deal" + (mt.tickets.length > 1 ? "s #" : " #") + mt.tickets.join(" / #") : "";
      // UPI / Local bank / Offline payouts: the UTR (or receipt) for that method is required and kept on the request
      const pk = p.type === "withdrawal" && METHOD_FIELDS[methodKind(p)] && METHOD_FIELDS[methodKind(p)].paid;
      let paid = null; if (pk) { paid = checkFields(pk, d.paid || d); if (paid.date && paid.date > localDay(nowIso())) throw new CrmError("The transfer date can't be in the future.", 422, { date: "Check it" }); }
      const given = (paid ? clean(paid.utr || paid.receipt_no || ("Cash, handed over by " + paid.handed_by), 120) : "") || clean(d.reference, 120) || (p.gateway ? clean(p.gateway.txid || p.gateway.ext_id, 120) : "");
      if (paid) { p.paid_fields = paid; store.put("payments", p); }
      const ref = pays ? given : [deal, given].filter(Boolean).join(" · ");
      if (p.type !== "transfer" && !ref) throw new CrmError(pays ? "Enter the payout reference (bank or USDT transaction)." : "Enter the payment or back-office reference.", 422, { reference: "Required" });
      if (p.type !== "transfer" && !(mt && mt.matched)) p.manual = { by: u.id, at: nowIso() }; // recorded by hand (done in MT5 Manager)
      if (mt) p.mt5 = mt.record;
      const l = leadOfClient(x);
      if (l && mt) { activity(l, u, "portal", { label: mt.matched ? `${cap(p.type === "ib_payout" ? "partner payout" : p.type)} ${p.reference} confirmed: seen in MT5 (${deal})` : `${cap(p.type === "ib_payout" ? "partner payout" : p.type)} ${p.reference} confirmed without an MT5 match: ${mt.reason}` }); saveLead(l); }
      return completePayment(u, p, amt, ref, clean(d.note, 300));
    }
    // The money is where it should be: close the request, move the shown balance (unless MT5 already did), FTD, emails
    function completePayment(u, p, amt, ref, note) {
      const x = store.get("clients", p.client_id), a = store.get("accounts", p.account_id);
      Object.assign(p, { status: "completed", amount_requested: p.amount_requested || p.amount, amount: amt, ext_reference: ref, completed_at: nowIso(), completed_by: u.id, note: note || p.note });
      store.put("payments", p);
      // the shown balance moves here, except on accounts the MT5 sync reads (their balance comes from MT5, which already has it)
      const adj = (acc, delta) => { if (acc && acc.kind === "live" && !(mt5Mode() === "api" && acc.mt5_seen_at)) { acc.balance = money2((Number(acc.balance) || 0) + delta); acc.balance_at = acc.balance_at || nowIso(); store.put("accounts", acc); } };
      if (p.type === "deposit") adj(a, amt); else if (p.type === "withdrawal") adj(a, -amt); else if (p.type === "transfer") { adj(a, -amt); adj(store.get("accounts", p.to_account_id), amt); }
      const l = leadOfClient(x);
      if (p.type === "deposit" && l) {
        activity(l, u, "portal", { label: `Deposit ${p.reference} received: $${amt} by ${p.method_name}` });
        if (l.stage !== "funded") { // first deposit of the client's own money → verified FTD
          let dep = store.all("deposits").find(z => z.lead_id === l.id && z.status === "pending");
          if (!dep) dep = makeDeposit(l, u, { amount: amt, method: p.method_name, tx_ref: ref || p.reference, account_id: a ? a.login : "", note: "Client area deposit " + p.reference });
          Object.assign(dep, { amount: amt, method: dep.method || p.method_name, tx_ref: dep.tx_ref || ref, proof_file_id: dep.proof_file_id || p.proof_file_id || null });
          applyVerifiedDeposit(l, dep, u);
        } else saveLead(l);
        fire("deposit_received", l, { amount: "$" + amt.toLocaleString(), method: p.method_name || "", reference: p.reference, account: a ? a.login : "" });
      } else if (l) { activity(l, u, "portal", { label: `${cap(p.type)} ${p.reference} done: $${amt}` }); saveLead(l); if (p.type === "withdrawal") fire("withdrawal_paid", l, { amount: "$" + amt.toLocaleString(), method: p.method_name || "", reference: p.reference, account: a ? a.login : "" }); }
      ibPayoutClosed(p, u);
      try { if (p.type === "deposit") depositBonusFor(p); else if (p.type === "withdrawal") bonusBackFor(p); } catch (e) { console.error("Deposit bonus:", e.message); }
      clientMail(x, p.type === "deposit" ? "tpl_portal_deposit" : p.type === "withdrawal" ? "tpl_portal_withdrawal" : p.type === "ib_payout" ? "tpl_ib_payout" : "tpl_portal_transfer", { amount: "$" + amt.toLocaleString(), account: a ? a.login : "", reference: p.reference + (p.paid_fields && p.paid_fields.utr ? " (UTR " + p.paid_fields.utr + ")" : p.paid_fields && p.paid_fields.receipt_no ? " (receipt " + p.paid_fields.receipt_no + ")" : ""), method: p.method_name || "" });
      return pubPayment(p);
    }
    const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
    // Daily balance file exported from the broker back office: login, balance, equity
    function importBalances(u, rows) {
      need(u, isOps, "Only operations can import balances.");
      const res = { updated: 0, unknown: [], changed: [] }, at = nowIso();
      arr(rows).slice(0, 20000).forEach(r => {
        const login = digits(r.login || r.Login || r.account || r.Account); if (!login) return;
        const a = store.all("accounts").find(z => z.login === login && z.status !== "rejected");
        if (!a) { // accounts opened by sales before the client area: matched by the trading account on the lead
          const l = store.all("leads").find(z => z.account_id === login);
          if (!l) { res.unknown.push(login); return; }
          const prev = l.trading || {}, lots = r.lots ?? r.Lots ?? r.volume ?? r.Volume, lastT = r.last_trade ?? r.LastTrade ?? r["last trade"], eq = r.equity ?? r.Equity, bal = money2(r.balance ?? r.Balance);
          const t = { balance: bal, equity: eq !== undefined && eq !== "" ? money2(eq) : null, lots: lots !== undefined && lots !== "" && !isNaN(Number(lots)) ? Number(lots) : prev.lots || 0, last_trade_at: lastT && !isNaN(Date.parse(lastT)) ? new Date(Date.parse(lastT)).toISOString() : prev.last_trade_at || null, at };
          if (t.lots > (prev.lots || 0) && !lastT) t.last_trade_at = at;
          if (!t.last_trade_at && t.equity != null && Math.abs(t.equity - bal) >= 0.01) t.last_trade_at = at;
          l.trading = t; if (t.last_trade_at) { l.reached = l.reached || {}; if (!l.reached.trading) { l.reached.trading = t.last_trade_at; activity(l, u, "portal", { label: `Trading started on ${login}` }); } res.trading = (res.trading || 0) + 1; }
          saveLead(l); res.updated++; res.leads = (res.leads || 0) + 1; return;
        }
        const bal = money2(r.balance ?? r.Balance), eq = r.equity ?? r.Equity, lots = r.lots ?? r.Lots ?? r.volume ?? r.Volume, lastT = r.last_trade ?? r.LastTrade ?? r["last trade"];
        if (a.balance_at && Math.abs((Number(a.balance) || 0) - bal) >= 0.01) res.changed.push({ login, before: Number(a.balance) || 0, after: bal });
        a.balance = bal; if (eq !== undefined && eq !== "") a.equity = money2(eq); a.balance_at = at;
        // Trading activity: more lots than last time, a last-trade date, or open positions (equity differs from balance)
        let traded = null;
        if (lots !== undefined && lots !== "" && !isNaN(Number(lots))) { const n = Math.round(Number(lots) * 100) / 100; if (n > (Number(a.lots_total) || 0)) traded = at; a.lots_total = n; }
        if (lastT && !isNaN(Date.parse(lastT))) traded = new Date(Date.parse(lastT)).toISOString();
        if (!traded && a.equity != null && Math.abs(a.equity - bal) >= 0.01 && eq !== undefined && eq !== "") traded = at;
        store.put("accounts", a); res.updated++;
        if (traded) { recordTrading(a, traded, u); res.trading = (res.trading || 0) + 1; }
      });
      const s = settings(); s.portal = Object.assign({}, s.portal, { last_balance_import: at }); store.put("settings", s);
      res.changed = res.changed.slice(0, 200); res.unknown = res.unknown.slice(0, 200);
      return res;
    }
    function opsOverview(u) {
      need(u, x => isKyc(x) || isMgr(x));
      const pays = store.all("payments"), open = OPEN_PAY, today = localDay(nowIso()), month = today.slice(0, 7);
      const oldest = list => list.length ? Math.round((nowMs() - Math.min(...list.map(z => Date.parse(z.created_at || z.submitted_at)))) / 36e5 * 10) / 10 : null;
      const done = pays.filter(p => p.status === "completed");
      const sumBy = (type, pred) => sum(done.filter(p => p.type === type && pred(localDay(p.completed_at))).map(p => p.amount));
      const kycWait = store.all("clients").filter(x => (x.kyc || {}).status === "pending");
      const accWait = store.all("accounts").filter(a => ["requested", "creating"].includes(a.status));
      const q = t => pays.filter(p => p.type === t && open.includes(p.status));
      return {
        queues: { kyc: kycWait.length, kyc_oldest_h: oldest(kycWait.map(x => ({ created_at: x.kyc.submitted_at }))), accounts: accWait.length, accounts_oldest_h: oldest(accWait), deposits: q("deposit").length, deposits_oldest_h: oldest(q("deposit")), withdrawals: q("withdrawal").length, withdrawals_oldest_h: oldest(q("withdrawal")), transfers: q("transfer").length, second_approval: pays.filter(p => p.status === "first_approved").length },
        money: { dep_today: sumBy("deposit", d => d === today), wd_today: sumBy("withdrawal", d => d === today), dep_month: sumBy("deposit", d => d.slice(0, 7) === month), wd_month: sumBy("withdrawal", d => d.slice(0, 7) === month), pending_wd: sum(q("withdrawal").map(p => p.amount)) },
        clients: { total: store.size("clients"), today: store.all("clients").filter(x => localDay(x.created_at) === today).length, verified: store.all("clients").filter(x => (x.kyc || {}).status === "approved").length, funded: new Set(done.filter(p => p.type === "deposit").map(p => p.client_id)).size },
        accounts: { live: store.all("accounts").filter(a => a.kind === "live" && a.status === "open").length, demo: store.all("accounts").filter(a => a.kind === "demo" && a.status === "open").length },
        last_balance_import: (settings().portal || {}).last_balance_import || null,
        mt5: (() => { const st = mt5State(), api = mt5Mode() === "api", idx = api ? balanceDealIndex() : null, ms = api ? pays.filter(p => OPEN_PAY.includes(p.status)).map(p => ({ p, m: payMatch(p, idx) })).filter(z => z.m) : [];
          return { mode: mt5Mode(), account_creation: mt5Accounts(), last_ok_at: st.last_ok_at, last_error: st.last_error, failing_since: st.failing_since, unlinked: store.all("mt5_unlinked").filter(x => x.status === "open").length,
            accounts_failed: store.all("accounts").filter(a => a.status === "requested" && a.mt5_error).length,
            // operations moved the money in MT5 Manager: what's seen and waiting for a click, what's wrong, what's late
            seen: ms.filter(z => z.m.ok).length, mismatch: ms.filter(z => z.m.seen && !z.m.ok).length, late: ms.filter(z => z.m.late).length, unknown_refs: api ? mt5UnknownRefs(7).length : 0 }; })(),
      };
    }
    // Lead page: what the client has done in the client area
    function portalSummaryForLead(l, u) {
      const x = l.client_id ? store.get("clients", l.client_id) : store.all("clients").find(y => y.lead_id === l.id);
      if (!x) return null;
      const accs = store.all("accounts").filter(a => a.client_id === x.id), pays = store.all("payments").filter(p => p.client_id === x.id);
      return { client_id: x.id, email_verified: !!x.email_verified_at, verify: u ? verifyInfo(u, x) : null, kyc: (x.kyc || {}).status || "none", kyc_reason: (x.kyc || {}).reason || "", created_at: x.created_at, last_login_at: x.last_login_at || null,
        accounts: accs.map(a => ({ kind: a.kind, type_name: a.type_name, login: a.login, status: a.status, balance: a.balance, balance_at: a.balance_at })),
        open_requests: pays.filter(p => OPEN_PAY.includes(p.status)).map(p => ({ type: p.type, amount: p.amount, status: p.status, created_at: p.created_at })),
        deposited: sum(pays.filter(p => p.type === "deposit" && p.status === "completed").map(p => p.amount)), withdrawn: sum(pays.filter(p => p.type === "withdrawal" && p.status === "completed").map(p => p.amount)) };
    }

    /* =====================================================================
       CLIENT LIFECYCLE: one view of every person from first contact to active trader.
       The lead is the master record; the client-area account, trading accounts and money link to it.
       ===================================================================== */
    const LIFECYCLE = [
      { id: "lead_new", label: "New lead", group: "lead" }, { id: "lead_working", label: "Lead in progress", group: "lead" },
      { id: "registered", label: "Registered, onboarding incomplete", group: "onboarding" }, { id: "kyc_pending", label: "KYC under review", group: "onboarding" },
      { id: "kyc_rejected", label: "KYC needs attention", group: "onboarding" }, { id: "verified", label: "Verified, no account", group: "onboarding" },
      { id: "account_open", label: "Account open, not funded", group: "conversion" }, { id: "funded", label: "Funded, not trading", group: "client" },
      { id: "trading", label: "Active trader", group: "client" }, { id: "dormant", label: "Dormant client", group: "client" }, { id: "closed", label: "Lost / invalid", group: "closed" },
    ];
    const LC = Object.fromEntries(LIFECYCLE.map(x => [x.id, x]));
    const DORMANT_DAYS = () => Number((settings().lifecycle || {}).dormant_days) || 30;
    // While a list, report or tick runs, accounts and payments are indexed once instead of scanned per lead
    let FX = null;
    function withFacts(fn) { if (FX) return fn(); const by = (col, key) => { const m = new Map(); store.all(col).forEach(o => { const k = o[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(o); }); return m; }; FX = { acc: by("accounts", "client_id"), pay: by("payments", "client_id") }; try { return fn(); } finally { FX = null; } }
    function clientFacts(l) {
      const x = l.client_id ? store.get("clients", l.client_id) : null;
      const accs = x ? (FX ? FX.acc.get(x.id) || [] : store.all("accounts").filter(a => a.client_id === x.id)) : [], live = accs.filter(a => a.kind === "live");
      const deps = x ? (FX ? FX.pay.get(x.id) || [] : store.all("payments").filter(p => p.client_id === x.id)).filter(p => p.type === "deposit" && p.status === "completed") : [];
      const lastDep = deps.map(p => p.completed_at).sort().pop() || l.funded_at || null;
      const lastTrade = live.map(a => a.last_trade_at).filter(Boolean).sort().pop() || (l.trading && l.trading.last_trade_at) || null;
      const tradingStarted = (x && x.trading_started_at) || live.map(a => a.trading_started_at).filter(Boolean).sort()[0] || (l.reached && l.reached.trading) || null;
      return { x, accs, live, deps, lastDep, lastTrade, tradingStarted, funded: l.stage === "funded" || deps.length > 0 };
    }
    function lifecycleOf(l, facts) {
      const f = facts || clientFacts(l), x = f.x, k = x ? (x.kyc || {}).status || "none" : "none", now = nowMs();
      if (f.funded) {
        const last = [f.lastTrade, f.lastDep].filter(Boolean).sort().pop();
        if (!f.tradingStarted) return "funded";
        return last && now - Date.parse(last) > DORMANT_DAYS() * 864e5 ? "dormant" : "trading";
      }
      if (l.stage === "lost" || l.stage === "invalid") return x ? (k === "approved" ? "verified" : "registered") : "closed";
      if (f.live.some(a => a.status === "open")) return "account_open";
      if (x) { if (k === "approved") return "verified"; if (k === "pending") return "kyc_pending"; if (k === "rejected" || k === "resubmit") return "kyc_rejected"; return "registered"; }
      if (l.stage === "kyc") return "verified";
      if (l.stage === "registered") return "account_open";
      return l.stage === "new" || l.stage === "attempting" ? (l.connected_calls ? "lead_working" : "lead_new") : "lead_working";
    }
    // Work lists: the people who need someone to act now
    const SEGMENTS = [
      { id: "uncontacted", label: "Not reached yet", hint: "Open leads nobody has spoken to" },
      { id: "incomplete", label: "Registration incomplete", hint: "Signed up in the client area but email or documents missing" },
      { id: "kyc_pending", label: "KYC pending", hint: "Documents waiting for compliance" },
      { id: "kyc_rejected", label: "KYC needs attention", hint: "Documents rejected or new ones requested" },
      { id: "verified_unfunded", label: "Verified, not funded", hint: "KYC approved or account open, no deposit yet" },
      { id: "funded_not_trading", label: "Funded, not trading", hint: "Deposited but no trading activity recorded" },
      { id: "dormant", label: "Dormant", hint: `Funded clients with no deposit or trade for ${30} days` },
      { id: "active", label: "Active traders", hint: "Traded or deposited recently" },
    ];
    function segmentOf(l, lc, f) {
      const out = [];
      if (OPEN.has(l.stage) && !l.connected_calls && !l.client_id && !l.dnc) out.push("uncontacted");
      if (lc === "registered") out.push("incomplete");
      if (lc === "kyc_pending") out.push("kyc_pending");
      if (lc === "kyc_rejected") out.push("kyc_rejected");
      if (lc === "verified" || lc === "account_open") out.push("verified_unfunded");
      if (lc === "funded") out.push("funded_not_trading");
      if (lc === "dormant") out.push("dormant");
      if (lc === "trading") out.push("active");
      return out;
    }
    const daysSince = iso => iso ? Math.max(0, Math.floor((nowMs() - Date.parse(iso)) / 864e5)) : null;
    function lifecycleRow(l, lc, f) {
      const x = f.x, t = store.all("tasks").filter(z => z.lead_id === l.id && !z.done_at).sort((a, b) => a.due_at.localeCompare(b.due_at))[0];
      const since = { registered: x && x.created_at, kyc_pending: x && x.kyc && x.kyc.submitted_at, kyc_rejected: x && x.kyc && x.kyc.decided_at, verified: x && x.kyc && x.kyc.decided_at, account_open: f.live.map(a => a.opened_at).filter(Boolean).sort()[0], funded: f.deps.map(p => p.completed_at).sort()[0] || l.funded_at, trading: f.lastTrade || f.lastDep, dormant: [f.lastTrade, f.lastDep].filter(Boolean).sort().pop() }[lc] || l.stage_at || l.created_at;
      return Object.assign(brief(l), { owner_id: l.owner_id, owner_name: userName(l.owner_id), lifecycle: lc, lifecycle_label: LC[lc].label, days: daysSince(since), source: l.utm_source || "direct", campaign: l.utm_campaign || "",
        email: l.email, client_id: x ? x.id : null, email_verified: !!(x && x.email_verified_at), kyc: x ? (x.kyc || {}).status || "none" : null, deposited: sum(f.deps.map(p => p.amount)) || l.deposit_amount || 0,
        balance: sum(f.live.filter(a => a.status === "open").map(a => Number(a.balance) || 0)), last_contact_at: l.last_call_at || l.last_activity_at, next_task: t ? { title: t.title, due_at: t.due_at } : null, created_at: l.created_at, last_trade_at: f.lastTrade });
    }
    function listLifecycle(u, f = {}) { return withFacts(() => listLifecycle0(u, f)); }
    function listLifecycle0(u, f) {
      need(u, x => isSales(x) || isKyc(x) || isMktMgr(x));
      const mine = u.role === "agent" || f.owner === "me";
      const counts = Object.fromEntries(SEGMENTS.map(s => [s.id, 0])), rows = [];
      for (const l of store.all("leads")) {
        if (mine && l.owner_id !== u.id) continue; if (!mine && f.owner && l.owner_id !== f.owner) continue;
        if (!canSee(u, l)) continue;
        const facts = clientFacts(l), lc = lifecycleOf(l, facts), segs = segmentOf(l, lc, facts);
        segs.forEach(s => counts[s]++);
        if (segs.includes(f.segment || "uncontacted") && rows.length < 2000) rows.push(lifecycleRow(l, lc, facts));
      }
      rows.sort((a, b) => (b.days || 0) - (a.days || 0));
      return { segments: SEGMENTS.map(s => Object.assign({}, s, { n: counts[s.id], hint: s.id === "dormant" ? `Funded clients with no deposit or trade for ${DORMANT_DAYS()} days` : s.hint })), rows: rows.slice(0, 500), total: rows.length };
    }
    function lifecycleForLead(l) { const facts = clientFacts(l), lc = lifecycleOf(l, facts); return { id: lc, label: LC[lc].label, group: LC[lc].group, trading_started_at: facts.tradingStarted, last_trade_at: facts.lastTrade, deposits: facts.deps.length, deposited: sum(facts.deps.map(p => p.amount)) }; }
    // Trading activity has no live MT5 link: operations records it, or the daily import detects it
    function markTradingStarted(u, accountId) {
      need(u, x => isOps(x) || isMgr(x), "Only operations or sales managers can record trading activity.");
      const a = store.get("accounts", accountId); if (!a || a.kind !== "live" || a.status !== "open") throw new CrmError("Choose an open live account.");
      recordTrading(a, nowIso(), u); return pubAccount(store.get("accounts", a.id));
    }
    function recordTrading(a, at, by) {
      a.last_trade_at = a.last_trade_at && a.last_trade_at > at ? a.last_trade_at : at;
      const first = !a.trading_started_at; if (first) a.trading_started_at = at; store.put("accounts", a);
      const x = store.get("clients", a.client_id); if (!x) return;
      if (!x.trading_started_at) { x.trading_started_at = at; store.put("clients", x); }
      const l = leadOfClient(x);
      if (l && first) { l.reached = l.reached || {}; l.reached.trading = l.reached.trading || at; activity(l, by || SYSTEM, "portal", { label: `Trading started on ${a.login}` }); saveLead(l); if (l.owner_id) notify(l.owner_id, `📈 ${x.first_name} ${x.last_name} started trading on ${a.login}`, l.id, "win"); }
    }
    function listTradingAccounts(u, f = {}) {
      need(u, x => isOps(x) || isMgr(x) || x.role === "compliance");
      let rows = store.all("accounts").filter(a => a.kind === (f.kind || "live") && (f.status ? a.status === f.status : a.status === "open"));
      if (f.q) { const q = lc(f.q); rows = rows.filter(a => a.login.includes(q) || (() => { const x = store.get("clients", a.client_id); return x && (x.first_name + " " + x.last_name + " " + x.email).toLowerCase().includes(q); })()); }
      const dd = DORMANT_DAYS() * 864e5, now = nowMs();
      // money that MT5 shows came into the account (balance deals), also when it was added in MT5 Manager without a deposit
      // request here. Company money (BONUS / JOINBONUS) doesn't count; credit is a different deal type and never counts.
      const mt5In = new Map(), bonusIn = new Set();
      store.all("mt5_deals").forEach(d => { if (d.action !== 2 || !(d.profit > 0) || d.missing_at) return; if (/^(JOIN)?BONUS\b/i.test(String(d.comment || "").trim())) { bonusIn.add(d.login); return; } mt5In.set(d.login, (mt5In.get(d.login) || 0) + d.profit); });
      let out = rows.map(a => {
        const x = store.get("clients", a.client_id), l = x ? leadOfClient(x) : null, deps = store.all("payments").filter(p => p.account_id === a.id && p.status === "completed");
        const dep = sum(deps.filter(p => p.type === "deposit").map(p => p.amount)), wd = sum(deps.filter(p => p.type === "withdrawal").map(p => p.amount));
        const inMt5 = money2(mt5In.get(a.login) || 0), funded = dep > 0 || inMt5 > 0 || (Number(a.balance) > 0 && !bonusIn.has(a.login)); // a balance from before the deal history, unless it's company bonus money
        const unrecorded = !dep && funded; // funded in MT5, but no deposit was recorded in the back office
        const status = !funded ? "unfunded" : !a.trading_started_at ? "not_trading" : a.last_trade_at && now - Date.parse(a.last_trade_at) > dd ? "dormant" : "active";
        return Object.assign(pubAccount(a), { client: x ? { id: x.id, name: x.first_name + " " + x.last_name, email: x.email, country: x.country } : null, owner_name: l ? userName(l.owner_id) : "", lead_id: l ? l.id : null, deposits: dep, withdrawals: wd, net: dep - wd, mt5_in: inMt5, unrecorded, activity: status });
      });
      // the tab counts are taken before the tab's own filter, so every tab shows its real number whichever one is open
      const all = out, byActivity = ["unfunded", "not_trading", "active", "dormant"].map(k => ({ k, n: all.filter(r => r.activity === k).length }));
      const withCredit = all.filter(r => Number(r.credit) > 0).length, unrecorded = all.filter(r => r.unrecorded).length;
      if (f.unrecorded) out = out.filter(r => r.unrecorded);
      if (f.activity) out = out.filter(r => r.activity === f.activity);
      if (f.credit) out = out.filter(r => Number(r.credit) > 0);
      out.sort((a, b) => f.credit ? (b.credit || 0) - (a.credit || 0) : (b.balance || 0) - (a.balance || 0));
      return { rows: out.slice(0, 1000), with_credit: withCredit, unrecorded, totals: { accounts: out.length, credit: money2(sum(out.map(r => Number(r.credit) || 0))), balance: sum(out.map(r => Number(r.balance) || 0)), equity: sum(out.map(r => Number(r.equity == null ? r.balance : r.equity) || 0)), deposits: sum(out.map(r => r.deposits)), withdrawals: sum(out.map(r => r.withdrawals)), lots: sum(out.map(r => Number(r.lots_total) || 0)) }, by_activity: byActivity, all_count: all.length };
    }

    /* =====================================================================
       MT5 WEB API (read-only sync). The server reads MT5 and hands the rows to these functions;
       the core never talks to the network. Unknown logins are listed for operations, never linked automatically.
       ===================================================================== */
    const mt5Mode = () => (opts.mt5Mode ? opts.mt5Mode() : "manual") === "api" ? "api" : "manual";
    const mt5Cfg = () => Object.assign({}, DEFAULT_SETTINGS.mt5, settings().mt5 || {});
    const mt5State = () => store.get("mt5_state", "sync") || { id: "sync", last_deal_time: null, last_sync_at: null, last_ok_at: null, last_error: null, failing_since: null, groups_found: [], counts: {}, alerts: [] };
    const accByLogin = login => store.all("accounts").find(a => a.login === String(login) && a.status !== "rejected") || null;
    const TRADE_ACTIONS = [0, 1], CLOSING_ENTRIES = [1, 2, 3]; // deal actions buy/sell; entries out, in/out, out-by
    // MT5 groups come only from Client area settings (account type → live group / demo group)
    const mt5Groups = () => { const out = []; portalCfg().account_types.forEach(t => { if (t.mt5_group) out.push({ group: t.mt5_group, type: t.id, kind: "live" }); if (t.mt5_demo_group) out.push({ group: t.mt5_demo_group, type: t.id, kind: "demo" }); });
      groupsAll().filter(g => g.type && !out.some(o => o.group.toLowerCase() === g.name.toLowerCase())).forEach(g => out.push({ group: g.name, type: g.type, kind: g.kind })); return out; };
    function mt5Alert(text) {
      const st = mt5State(); st.alerts = arr(st.alerts).concat([{ at: nowIso(), text: clean(text, 300) }]).slice(-50); store.put("mt5_state", st);
      opsUsers().forEach(u => notify(u.id, "⚠️ " + clean(text, 300), null, "ops"));
    }
    // What the next sync should read: our groups, the logins we know, deals since the last one (10 minutes overlap)
    function mt5SyncPlan() {
      const st = mt5State(), groups = [...new Set(mt5Groups().map(g => g.group))];
      const logins = [...new Set(store.all("accounts").filter(a => a.login && ["open", "closed"].includes(a.status)).map(a => a.login))];
      const from = st.last_deal_time ? new Date(Date.parse(st.last_deal_time) - 10 * 60000).toISOString() : new Date(nowMs() - 30 * 864e5).toISOString();
      return { groups, logins, deals_from: from, deals_to: new Date(nowMs() + 864e5).toISOString() };
    }
    const outOfRange = (login, range) => range && range.from && range.to && !(Number(login) >= range.from && Number(login) <= range.to);
    // Balances and account details. rows: { login, group, name, email, country, leverage, balance, equity, margin, margin_free, margin_level }
    function mt5IngestAccounts(rows, meta = {}) {
      const at = nowIso(), res = { updated: 0, unchanged: 0, unlinked: 0, new_unlinked: 0, legacy: 0, refused: 0 };
      const m2 = v => v == null || v === "" || isNaN(Number(v)) ? null : money2(v);
      arr(rows).forEach(r => {
        const login = digits(r.login); if (!login) return;
        if (outOfRange(login, meta.range)) { res.refused++; return; }
        const a = accByLogin(login);
        if (a) {
          const next = { balance: m2(r.balance) ?? a.balance, credit: m2(r.credit) ?? a.credit ?? null, equity: m2(r.equity) ?? a.equity, margin: m2(r.margin), margin_free: m2(r.margin_free), margin_level: m2(r.margin_level), leverage: Number(r.leverage) || a.leverage, group: clean(r.group, 80) || a.group };
          const changed = Object.keys(next).some(k => next[k] !== a[k]);
          if (!changed && a.mt5_seen_at && nowMs() - Date.parse(a.mt5_seen_at) < 15 * 60000) { res.unchanged++; return; }
          if (a.balance_at && next.balance !== a.balance) a.balance_prev = a.balance;
          Object.assign(a, next, { balance_at: at, mt5_seen_at: at }); store.put("accounts", a); res.updated++; return;
        }
        // accounts sales opened before the client area: matched by the trading account on the lead
        const l = store.all("leads").find(z => z.account_id === login);
        if (l) {
          const t = Object.assign({}, l.trading), bal = m2(r.balance), eq = m2(r.equity);
          if (t.balance !== bal || t.equity !== eq || !t.at || nowMs() - Date.parse(t.at) > 6 * 3600e3) { l.trading = Object.assign(t, { balance: bal, equity: eq, at }); saveLead(l); }
          res.legacy++; return;
        }
        const id = "UL" + login, cur = store.get("mt5_unlinked", id), u = cur || { id, login, status: "open", first_seen_at: at };
        if (u.status === "linked" && accByLogin(login)) return;
        Object.assign(u, { group: clean(r.group, 80), name: clean(r.name, 120), email: clean(r.email, 160), country: clean(r.country, 80), leverage: Number(r.leverage) || null, balance: m2(r.balance), equity: m2(r.equity), registered_at: r.registered_at || null, last_seen_at: at });
        store.put("mt5_unlinked", u);
        if (u.status === "open") { res.unlinked++; if (!cur) { res.new_unlinked++; } }
      });
      if (res.new_unlinked) opsUsers().forEach(x => notify(x.id, `🔗 ${res.new_unlinked} MT5 account${res.new_unlinked > 1 ? "s" : ""} not linked to a client. Link them in Trading → Unlinked MT5 accounts`, null, "ops"));
      const st = mt5State(); st.last_accounts_at = at; if (meta.groups_found) st.groups_found = arr(meta.groups_found).slice(0, 50);
      st.counts = Object.assign({}, st.counts, { accounts_updated: res.updated, unlinked: store.all("mt5_unlinked").filter(u => u.status === "open").length, legacy: res.legacy, refused: res.refused });
      store.put("mt5_state", st);
      return res;
    }
    // Deals since the last sync (overlapping), deduplicated by ticket. Trading deals feed the existing activity logic.
    // seen = { from, to, logins }: the window and logins this sync read in full; our deals there that MT5 no longer returns are marked missing
    function mt5IngestDeals(rows, seen) {
      const res = { new: 0, duplicate: 0, changed: 0, trading: 0, balance: 0, missing: 0 }, st = mt5State(), newBalance = []; let maxT = st.last_deal_time;
      const accs = new Map(store.all("accounts").filter(a => a.login && a.status !== "rejected").map(a => [a.login, a])), touched = new Map(), legacy = new Map();
      arr(rows).forEach(r => {
        const ticket = digits(r.ticket); if (!ticket || !r.time || isNaN(Date.parse(r.time))) return;
        const id = "MD" + ticket, cur = store.get("mt5_deals", id), login = digits(r.login), a = accs.get(login) || null;
        const d = { id, ticket, login, account_id: a ? a.id : null, client_id: a ? a.client_id : null, time: new Date(Date.parse(r.time)).toISOString(), action: Number(r.action), entry: Number(r.entry) || 0, symbol: clean(r.symbol, 32), lots: Math.round((Number(r.lots) || 0) * 10000) / 10000, price: Number(r.price) || 0, profit: money2(r.profit), commission: money2(r.commission), swap: money2(r.swap), position_id: clean(r.position_id, 24), comment: clean(r.comment, 64) };
        if (!maxT || d.time > maxT) maxT = d.time;
        if (cur) { // the overlap brings deals back; MT5 can correct a deal but never reuses a ticket
          if (cur.missing_at) { delete cur.missing_at; store.put("mt5_deals", cur); mt5Alert(`MT5 deal #${ticket} is back after it was missing. Its reversed commission lines stay reversed; adjust them in the partner's ledger if needed.`); }
          if (["login", "time", "action", "entry", "symbol", "lots", "profit", "commission", "swap", "comment", "position_id"].every(k => cur[k] === d[k]) && cur.account_id === d.account_id) { res.duplicate++; return; }
          const lotsChanged = cur.lots !== d.lots || cur.symbol !== d.symbol || cur.login !== d.login;
          store.put("mt5_deals", Object.assign(cur, d, { changed_at: nowIso() })); res.changed++; if (lotsChanged) ibDealChanged(cur, "Deal changed in MT5"); return;
        }
        store.put("mt5_deals", Object.assign(d, { synced_at: nowIso() })); res.new++;
        if (d.action === 2) { res.balance++; newBalance.push(d); }
        if (!TRADE_ACTIONS.includes(d.action)) return;
        res.trading++;
        if (a && a.kind === "live") {
          if (CLOSING_ENTRIES.includes(d.entry)) a.lots_total = Math.round(((Number(a.lots_total) || 0) + d.lots) * 100) / 100;
          if (!touched.has(a.id) || d.time > touched.get(a.id)) touched.set(a.id, d.time);
        } else if (!a) { const l = store.all("leads").find(z => z.account_id === login); if (l) { const g = legacy.get(l.id) || { l, at: d.time, lots: 0 }; if (d.time > g.at) g.at = d.time; if (CLOSING_ENTRIES.includes(d.entry)) g.lots += d.lots; legacy.set(l.id, g); } }
      });
      touched.forEach((at, id) => recordTrading(store.get("accounts", id), at, SYSTEM));
      legacy.forEach(({ l, at, lots }) => {
        const t = Object.assign({}, l.trading); t.lots = Math.round(((Number(t.lots) || 0) + lots) * 100) / 100; if (!t.last_trade_at || at > t.last_trade_at) t.last_trade_at = at; t.at = nowIso(); l.trading = t;
        l.reached = l.reached || {}; if (!l.reached.trading) { l.reached.trading = at; activity(l, SYSTEM, "portal", { label: `Trading started on ${l.account_id}` }); } saveLead(l);
      });
      if (newBalance.length) res.seen = mt5NoticeBalance(newBalance); // operations is told; nothing is confirmed automatically
      if (seen && seen.from && seen.to && arr(seen.logins).length) { // a deal MT5 removed: kept, marked missing, its commission reversed (never deleted)
        const got = new Set(arr(rows).map(r => digits(r.ticket))), logins = new Set(arr(seen.logins).map(String)), from = new Date(Date.parse(seen.from)).toISOString(), to = new Date(Date.parse(seen.to)).toISOString();
        store.all("mt5_deals").filter(d => !d.missing_at && d.time >= from && d.time <= to && logins.has(d.login) && !got.has(d.ticket)).forEach(d => {
          d.missing_at = nowIso(); store.put("mt5_deals", d); res.missing++;
          if (store.all("commissions").some(l => l.deal_ticket === d.ticket && l.status !== "reversed")) ibDealChanged(d, "Deal no longer in MT5");
        });
        if (res.missing) mt5Alert(`${res.missing} MT5 deal${res.missing > 1 ? "s" : ""} we had synced ${res.missing > 1 ? "are" : "is"} no longer in MT5. Kept and marked missing; any commission on ${res.missing > 1 ? "them" : "it"} was reversed.`);
      }
      res.ib_lines = ibCfg().run_mode === "live" ? ibProcessDeals() : 0;   // daily mode: the 3:00 AM IST run does it
      st.last_deal_time = maxT; st.last_deals_at = nowIso(); st.counts = Object.assign({}, st.counts, { deals: store.size("mt5_deals"), deals_new: res.new }); store.put("mt5_state", st);
      return res;
    }
    // Open positions: a snapshot per account (logins = the accounts this snapshot covers; their other positions were closed)
    function mt5IngestPositions(rows, logins) {
      const covered = new Set(arr(logins).map(String)), seen = new Set(), per = new Map(), at = nowIso();
      arr(rows).forEach(r => {
        const pid = digits(r.position_id), login = digits(r.login); if (!pid || !login) return;
        covered.add(login); const a = accByLogin(login), id = "MP" + pid, cur = store.get("mt5_positions", id);
        const p = { id, position_id: pid, login, account_id: a ? a.id : null, client_id: a ? a.client_id : null, symbol: clean(r.symbol, 32), action: Number(r.action), lots: Number(r.lots) || 0, price_open: Number(r.price_open) || 0, price_current: Number(r.price_current) || 0, profit: money2(r.profit), swap: money2(r.swap), opened_at: r.opened_at || null };
        if (!cur || ["lots", "price_current", "profit", "swap", "account_id"].some(k => cur[k] !== p[k])) store.put("mt5_positions", Object.assign(p, { synced_at: at }));
        seen.add(id); const g = per.get(login) || { n: 0, profit: 0, first: null }; g.n++; g.profit += p.profit; if (p.opened_at && (!g.first || p.opened_at < g.first)) g.first = p.opened_at; per.set(login, g);
      });
      let closed = 0; store.all("mt5_positions").filter(p => covered.has(p.login) && !seen.has(p.id)).forEach(p => { store.remove("mt5_positions", p.id); closed++; });
      covered.forEach(login => {
        const a = accByLogin(login); if (!a) return; const g = per.get(login) || { n: 0, profit: 0, first: null };
        if ((a.positions_open || 0) !== g.n || money2(a.floating || 0) !== money2(g.profit)) { a.positions_open = g.n; a.floating = money2(g.profit); store.put("accounts", a); }
        if (g.n && a.kind === "live" && a.status === "open" && (!a.trading_started_at || (g.first && (!a.last_trade_at || g.first > a.last_trade_at)))) recordTrading(a, g.first || at, SYSTEM);
      });
      return { open: seen.size, closed };
    }
    function mt5SyncDone(r = {}) {
      const st = mt5State(), at = nowIso(); st.last_sync_at = at;
      if (r.ok) { if (st.failing_since) mt5Alert("MT5 sync is working again"); Object.assign(st, { last_ok_at: at, last_error: null, failing_since: null, last_result: r.summary || null }); }
      else {
        st.last_error = clean(r.error, 300);
        if (!st.failing_since) { st.failing_since = at; store.put("mt5_state", st); mt5Alert("MT5 sync failed: " + st.last_error + ". Balances and trades are not updating."); return mt5State(); }
      }
      store.put("mt5_state", st); return st;
    }
    // The MT5 call log (mt5_ops): calls a person started (or tied to an account action, or refused) get one row with every call;
    // the timer's routine reads are summed per hour (count and last retcode per command, failed calls in full). No secrets:
    // lib/mt5.js masks passwords and the sign-in answers before they get here.
    function mt5LogCalls(calls, by, opId) {
      const list = arr(calls).filter(c => c && c.command).slice(0, 500); if (!list.length) return null;
      const who = by && by.id ? by.id : SYSTEM.id, at = nowIso();
      const row = c => ({ command: clean(c.command, 60), params: c.params && typeof c.params === "object" ? c.params : {}, retcode: clean(c.retcode, 80) || null, error: clean(c.error, 300) || null, refused: !!c.refused, at: c.at || at, ms: Number(c.ms) || 0 });
      if (who !== SYSTEM.id || opId || list.some(c => c.refused)) {
        const o = { id: newId("MC"), kind: "calls", command: [...new Set(list.map(c => c.command))].join(", ").slice(0, 300), status: list.some(c => c.error || c.refused) ? "failed" : "done", op_id: opId || null, by: who, calls: list.slice(0, 60).map(row), calls_total: list.length, created_at: list[0].at || at, finished_at: at };
        store.put("mt5_ops", o); return o;
      }
      const id = "MCH" + at.slice(0, 13).replace(/\D/g, ""), cur = store.get("mt5_ops", id), o = cur || { id, kind: "sync_reads", by: SYSTEM.id, counts: {}, errors: [], created_at: list[0].at || at };
      list.forEach(c => { const g = o.counts[c.command] || { n: 0, failed: 0, retcode: null }; g.n++; if (c.error) { g.failed++; o.errors = arr(o.errors).concat([row(c)]).slice(-20); } else g.retcode = clean(c.retcode, 80); o.counts[c.command] = g; });
      Object.assign(o, { command: Object.keys(o.counts).join(", "), status: o.errors.length ? "failed" : "done", calls_total: sum(Object.values(o.counts).map(g => g.n)), finished_at: at });
      store.put("mt5_ops", o);
      if (!cur) { const old = new Date(nowMs() - 90 * 864e5).toISOString(); store.all("mt5_ops").filter(z => z.kind === "sync_reads" && z.created_at < old).forEach(z => store.remove("mt5_ops", z.id)); } // keep 90 days
      return o;
    }
    function mt5Status(u) {
      need(u, x => isOps(x) || isKyc(x) || isMgr(x));
      const st = mt5State();
      return { mode: mt5Mode(), account_creation_enabled: !!mt5Cfg().account_creation_enabled, auto_demo: !!mt5Cfg().auto_demo, money_enabled: !!mt5Cfg().money_enabled, money_second_over: moneyLimit(), money_otp_email: mt5Cfg().money_otp_email || "", demo_group: mt5Cfg().demo_group || "", demo_server: mt5Cfg().demo_server || "AbselMarkets-Demo", client_demo: clientDemoCfg(), demo_inactive_days: demoDays(), match_after_hours: matchHours(), groups: mt5Groups(), sync: { last_sync_at: st.last_sync_at, last_ok_at: st.last_ok_at, last_error: st.last_error, failing_since: st.failing_since, last_deal_time: st.last_deal_time, groups_found: st.groups_found, counts: st.counts, last_result: st.last_result || null },
        alerts: arr(st.alerts).slice(-10).reverse(), unlinked: store.all("mt5_unlinked").filter(x => x.status === "open").length, deals: store.size("mt5_deals"), positions: store.size("mt5_positions") };
    }
    // Operations links an MT5 account to a client (never automatic)
    function listMt5Unlinked(u, f = {}) {
      need(u, isOps, "Only operations can link MT5 accounts.");
      const st = f.status || "open", q = lc(f.q);
      return store.all("mt5_unlinked").filter(x => (st === "spare" ? ["spare", "reserved"].includes(x.status) : x.status === st) && (!q || (x.login + " " + x.name + " " + x.email).toLowerCase().includes(q))).sort((a, b) => String(b.first_seen_at).localeCompare(String(a.first_seen_at))).slice(0, 500)
        .map(x => Object.assign({}, x, { linked_by_name: x.linked_by ? userName(x.linked_by) : "", suggest: (() => { const c = x.email && store.all("clients").find(y => y.email === lc(x.email)); return c ? { id: c.id, name: c.first_name + " " + c.last_name, email: c.email } : null; })() }));
    }
    function mt5LinkAccount(u, id, d = {}) {
      need(u, isOps, "Only operations can link MT5 accounts.");
      const x0 = store.get("mt5_unlinked", id); if (!x0 || x0.status !== "open") throw new CrmError("This MT5 account isn't waiting to be linked.");
      const x = store.get("clients", d.client_id); if (!x) throw new CrmError("Choose the client.", 422, { client_id: "Required" });
      if (accByLogin(x0.login)) throw new CrmError("That login is already linked to another account.");
      const map = mt5Groups().find(g => g.group === x0.group), types = portalCfg().account_types;
      const t = types.find(z => z.id === d.type) || (map && types.find(z => z.id === map.type)); if (!t) throw new CrmError("Choose the account type.", 422, { type: "Required" });
      const kind = d.kind === "demo" || d.kind === "live" ? d.kind : map ? map.kind : "live";
      const a = { id: newId("T"), client_id: x.id, lead_id: x.lead_id, kind, type: t.id, type_name: t.name, platform: "MT5", leverage: x0.leverage || defaultLeverage(t), currency: arr(t.currencies)[0] || "USD", status: "open", login: x0.login, server: portalCfg().default_server, group: x0.group, balance: x0.balance || 0, equity: x0.equity, balance_at: nowIso(), mt5_seen_at: x0.last_seen_at, created_at: nowIso(), opened_at: nowIso(), opened_by: u.id, reject_reason: "", linked_from_mt5: true };
      store.put("accounts", a);
      Object.assign(x0, { status: "linked", linked_at: nowIso(), linked_by: u.id, account_id: a.id, client_id: x.id }); store.put("mt5_unlinked", x0);
      // deals already synced for this login now belong to the client
      store.all("mt5_deals").filter(z => z.login === a.login && !z.account_id).forEach(z => { z.account_id = a.id; z.client_id = x.id; store.put("mt5_deals", z); });
      portalLog(x, `MT5 account ${a.login} linked by operations (${kind} ${t.name})`, { by: u });
      return accountOpened(u, a, { mail: false });
    }
    function mt5IgnoreUnlinked(u, id, reason) {
      need(u, isOps, "Only operations can do this.");
      const x0 = store.get("mt5_unlinked", id); if (!x0) throw new CrmError("Not found.", 404);
      const why = clean(reason, 200); if (!why) throw new CrmError("Say why it isn't a client account.", 422, { reason: "Required" });
      Object.assign(x0, { status: "ignored", ignored_reason: why, ignored_by: u.id, ignored_at: nowIso() }); store.put("mt5_unlinked", x0); return x0;
    }
    // Our completed money movements per login against MT5 balance deals. A deal whose comment has our reference matches
    // (for display: confirming a request is always a person's click); any other balance deal was made outside the system.
    function mt5Reconcile(u, f = {}) {
      need(u, isOps, "The MT5 reconciliation is for operations.");
      const to = /^\d{4}-\d{2}-\d{2}$/.test(f.to || "") ? f.to : localDay(nowIso()), from = /^\d{4}-\d{2}-\d{2}$/.test(f.from || "") ? f.from : localDay(new Date(nowMs() - 30 * 864e5).toISOString());
      const inR = iso => { const d = localDay(iso); return d >= from && d <= to; }, loginOf = id => (store.get("accounts", id) || {}).login || "";
      const ours = [];
      store.all("payments").filter(p => p.status === "completed" && inR(p.completed_at)).forEach(p => {
        if (p.type === "deposit" || (p.type === "ib_payout" && p.method === "mt5")) ours.push({ login: loginOf(p.account_id), amount: p.amount, ref: p.reference, payment_id: p.id, type: p.type === "deposit" ? p.type : "partner payout", at: p.completed_at });
        else if (p.type === "withdrawal") ours.push({ login: loginOf(p.account_id), amount: -p.amount, ref: p.reference, payment_id: p.id, type: p.type, at: p.completed_at });
        else if (p.type === "transfer") { ours.push({ login: loginOf(p.account_id), amount: -p.amount, ref: p.reference, payment_id: p.id, type: "transfer out", at: p.completed_at }); ours.push({ login: loginOf(p.to_account_id), amount: p.amount, ref: p.reference, payment_id: p.id, type: "transfer in", at: p.completed_at }); }
      });
      // balance adjustments sent from MT5 money (ADJ <id>); credit (action 3) isn't balance and isn't compared here
      store.all("mt5_ops").filter(o => o.kind === "money" && !o.payment_id && o.type === "balance" && o.status === "done" && inR(o.finished_at)).forEach(o => ours.push({ login: o.login, amount: o.signed, ref: o.comment, type: "adjustment", at: o.finished_at }));
      // company-funded $100 accounts, credited by Absel Markets with comment BONUS <id>
      store.all("bonuses").filter(b => b.credited_at && inR(b.credited_at) && digits(b.account_id)).forEach(b => ours.push({ login: digits(b.account_id), amount: b.amount, ref: b.id, bonus_id: b.id, type: "bonus", at: b.credited_at }));
      const deals = store.all("mt5_deals").filter(d => d.action === 2 && inR(d.time)), used = new Set(), by = new Map();
      const row = login => { if (!by.has(login)) { const a = accByLogin(login), x = a && store.get("clients", a.client_id); by.set(login, { login, account_id: a ? a.id : null, client: x ? { id: x.id, name: x.first_name + " " + x.last_name } : null, ours_in: 0, ours_out: 0, mt5_in: 0, mt5_out: 0, matched: 0, ours_unmatched: [], outside: [] }); } return by.get(login); };
      ours.forEach(o => {
        const r = row(o.login); if (o.amount > 0) r.ours_in += o.amount; else r.ours_out -= o.amount;
        const d = deals.find(z => !used.has(z.id) && z.login === o.login && o.ref && z.comment.includes(o.ref) && Math.sign(z.profit) === Math.sign(o.amount));
        if (d) { used.add(d.id); r.matched++; if (money2(d.profit) !== money2(o.amount)) r.ours_unmatched.push(Object.assign({}, o, { why: `MT5 deal #${d.ticket} has ${money2(d.profit)}` })); } else r.ours_unmatched.push(Object.assign({}, o, { why: "No MT5 balance deal with this reference" }));
      });
      deals.forEach(d => { const r = row(d.login); if (d.profit > 0) r.mt5_in += d.profit; else r.mt5_out -= d.profit; if (!used.has(d.id)) { const hint = r.ours_unmatched.find(o => money2(o.amount) === money2(d.profit)); r.outside.push({ ticket: d.ticket, amount: d.profit, comment: d.comment, time: d.time, possible: hint ? hint.ref : null }); } });
      const rows = [...by.values()].map(r => Object.assign(r, { ours_in: money2(r.ours_in), ours_out: money2(r.ours_out), mt5_in: money2(r.mt5_in), mt5_out: money2(r.mt5_out), diff: money2((r.mt5_in - r.mt5_out) - (r.ours_in - r.ours_out)) }))
        .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || b.outside.length - a.outside.length || String(a.login).localeCompare(String(b.login)));
      const sync = mt5State();
      return { from, to, rows, totals: { logins: rows.length, ours_in: money2(sum(rows.map(r => r.ours_in))), ours_out: money2(sum(rows.map(r => r.ours_out))), mt5_in: money2(sum(rows.map(r => r.mt5_in))), mt5_out: money2(sum(rows.map(r => r.mt5_out))), matched: sum(rows.map(r => r.matched)), unmatched: sum(rows.map(r => r.ours_unmatched.length)), outside: sum(rows.map(r => r.outside.length)), with_difference: rows.filter(r => r.diff).length }, mode: mt5Mode(), last_deal_time: sync.last_deal_time, last_ok_at: sync.last_ok_at };
    }

    /* =====================================================================
       MT5: ACCOUNTS (the only writes) AND MATCHING MANUAL MONEY OPERATIONS.
       Our system never moves money in MT5. Operations credits and debits in MT5 Manager with our reference in the comment
       (DEP, WD, TRF-OUT / TRF-IN, IB or BONUS followed by the reference); the sync reads those balance deals and they are
       matched here for display. A match is only ever confirmed by a person's click.
       Account creation and leverage changes need MT5 account creation switched on; each attempt is a line in mt5_ops.
       ===================================================================== */
    const mt5Accounts = () => mt5Mode() === "api" && !!mt5Cfg().account_creation_enabled;
    const needAccounts = () => { if (!mt5Accounts()) throw new CrmError(mt5Mode() !== "api" ? "MT5 is in manual mode. Open the account in MT5 Manager and record it." : "MT5 account creation is switched off (Client area settings → MT5). Open the account in MT5 Manager and record it."); };
    const loginOk = login => /^\d{3,12}$/.test(String(login || ""));
    // logins the client already has: a "find the account MT5 created" check must never pick one of these
    const takenLogins = accId => { const a = store.get("accounts", accId); return a ? store.all("accounts").filter(z => z.client_id === a.client_id && z.login && z.id !== a.id && z.status !== "rejected").map(z => z.login) : []; };
    // every login we already know of, so a new account never starts from one of them (MT5 itself has the last word)
    const defaultLeverage = t => { const l = arr(t && t.leverages).map(Number).filter(Boolean); return !l.length ? 500 : l.includes(500) ? 500 : Math.max(...l); };
    const mt5UsedLogins = () => [...store.all("accounts"), ...store.all("mt5_unlinked")].map(z => z.login).filter(Boolean);
    const opRequest = op => op && ({ op_id: op.id, kind: op.kind, login: op.login, reuse_login: op.reuse_login || undefined, demo_login: op.demo_login || undefined, demo_balance: op.demo_balance || undefined, money: op.kind === "money" ? { type: op.type, amount: op.signed, comment: op.comment } : undefined, check_first: !!op.check_first, taken: op.kind === "create_account" ? takenLogins(op.account_id) : undefined, since: new Date(Date.parse(op.created_at) - 3600e3).toISOString(), group: op.group, leverage: op.leverage, name: op.name, email: op.email, country: op.country, city: op.city, phone: op.phone, comment: op.comment, account_id: op.account_id });
    // The server's answer for one account action. res: { ok, retcode, error, unknown, found_existing, login, group }
    function mt5OpResult(opId, res = {}, secret) {
      const op = store.get("mt5_ops", opId); if (!op) throw new CrmError("MT5 operation not found.", 404);
      if (op.status === "done") return { ok: true, op, already: true };
      const by = store.get("users", op.by) || SYSTEM;
      Object.assign(op, { finished_at: nowIso(), retcode: res.retcode != null ? String(res.retcode) : op.retcode || null, response: { ok: !!res.ok, ticket: res.ticket || null, login: res.login || null, group: res.group || null, found_existing: !!res.found_existing, error: clean(res.error, 300) || null } });
      if (res.ok) { op.status = "done"; op.found_existing = !!res.found_existing; op.error = null; }
      else if (res.unknown) { op.status = "unknown"; op.error = clean(res.error, 300) || "MT5 didn't answer"; }
      else { op.status = "failed"; op.error = clean(res.error, 300) || "MT5 refused the operation"; }
      store.put("mt5_ops", op);
      if (op.kind === "create_account") return Object.assign({ op }, accountCreated(op, res, secret, by));
      if (op.kind === "leverage") return Object.assign({ op }, leverageDone(op, res, by));
      if (op.kind === "money") return Object.assign({ op }, moneyDone(op, res, by));
      return { ok: false, op };
    }
    // "Check MT5 again" for a request left in "Being opened" (MT5 or the server stopped mid-call): the server looks for the
    // account by its comment "ABSEL <request id>" before anything is created again
    function mt5OpToCheck(u, id) {
      need(u, isOps, "Only operations can do this.");
      const op = store.get("mt5_ops", id) || store.all("mt5_ops").filter(o => o.kind === "create_account" && o.account_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (!op || op.kind !== "create_account" || !["unknown", "sending"].includes(op.status)) throw new CrmError("Nothing waiting for MT5 here.");
      return Object.assign(opRequest(op), { check_only: true });
    }
    // The check found nothing: the account was never created. The request goes back so operations can try again.
    function mt5OpNotFound(opId) {
      const op = store.get("mt5_ops", opId); if (!op || !["unknown", "sending"].includes(op.status)) return null;
      if (op.kind === "money") return mt5OpResult(opId, { ok: false, error: `Checked: MT5 has no deal with comment “${op.comment}”, so nothing was posted. You can retry.` });
      return mt5OpResult(opId, { ok: false, error: `Checked: no account with comment “${op.comment || "ABSEL " + op.account_id}” is in MT5, so none was created. You can retry.` });
    }
    // Requests still "Being opened" after a few minutes (the server stopped during the call): checked again when the server starts
    function mt5StuckCreations(minutes = 2) {
      return store.all("mt5_ops").filter(o => ["create_account", "money"].includes(o.kind) && ["sending", "unknown"].includes(o.status) && nowMs() - Date.parse(o.created_at) > minutes * 60000).map(o => Object.assign(opRequest(o), { check_only: true }));
    }
    // Demo requests are approved straight away only with both switches on (Client area settings → MT5)
    const mt5AutoDemo = () => mt5Accounts() && !!mt5Cfg().auto_demo;
    // Approve and create in MT5 (operations or admin; demo also automatically). The account starts empty: we never fund it.
    // The request is locked as "creating" in the same transaction, so a double click or a second person can't create it twice.
    function mt5AccountCreate(u, id, o2) {
      need(u, isOps, "Only operations or an admin can approve accounts."); needAccounts();
      const a = store.get("accounts", id); if (!a) throw new CrmError("Account request not found.", 404);
      if (a.status === "creating") throw new CrmError("This account is already being opened in MT5.");
      if (a.status !== "requested") throw new CrmError("This request was already handled.");
      const x = store.get("clients", a.client_id);
      if (a.kind === "live" && (!x || (x.kyc || {}).status !== "approved")) throw new CrmError("The client's KYC is no longer approved, so a live account can't be opened. Reject the request or wait for new documents.");
      const t = portalCfg().account_types.find(z => z.id === a.type), group = t && (a.kind === "live" && a.ib_group ? a.ib_group : a.kind === "demo" ? t.mt5_demo_group : t.mt5_group);
      if (!group) throw new CrmError(`Set the MT5 ${a.kind === "demo" ? "demo " : ""}group for ${a.type_name} in settings (Client area settings → Account types).`);
      if (a.kind === "demo" ? !clientDemoCfg().leverages.map(Number).includes(Number(a.leverage)) && !(t.leverages || []).map(Number).includes(Number(a.leverage)) : (t.leverages && t.leverages.length && !t.leverages.map(Number).includes(Number(a.leverage)))) throw new CrmError("The requested leverage isn't allowed for this account type.");
      const prior = store.all("mt5_ops").filter(o => o.kind === "create_account" && o.account_id === a.id), now = nowIso();
      const dup = u.id === SYSTEM.id ? "" : dupAccountFor(a); if (dup && !(o2 && o2.confirm_duplicate)) throw new CrmError(`Possible duplicate: ${dup}. If the client really wants a second account, confirm it.`, 409, { duplicate: dup });
      const spare = a.kind === "live" && !prior.some(o => o.login) ? spareLogins()[0] : null;
      const op = { id: newId("MO"), kind: "create_account", command: "user/add", account_id: a.id, login: "", comment: "ABSEL " + a.id, group, leverage: Number(a.leverage) || 100,
        name: x ? (x.first_name + " " + x.last_name).trim() : "", email: x ? x.email : "", country: x ? x.country : "", city: x ? x.city || "" : "", phone: x ? (x.dial_code || "") + (x.phone || "") : "",
        status: "sending", attempt: prior.length + 1, check_first: prior.length > 0, by: u.id, request: { group, leverage: Number(a.leverage) || 100, kind: a.kind, comment: "ABSEL " + a.id }, created_at: now, finished_at: null };
      if (a.kind === "demo") { // client demo: named "Demo - <client name>", login from the demo series (MT5_DEMO_LOGIN_FROM–TO)
        op.name = ("Demo - " + op.name).slice(0, 128);
        const dl = prior.map(o => o.demo_login).filter(Boolean).pop() || nextDemoLogin();
        if (!dl) throw new CrmError(`All demo logins ${DEMO_FROM()}–${DEMO_TO()} are in use. Free some under MT5 → Sales demos.`);
        op.demo_login = dl; op.request.demo_login = dl; op.demo_balance = Math.min(Number(a.demo_balance) || 0, clientDemoCfg().max);
        store.put("mt5_unlinked", Object.assign(store.get("mt5_unlinked", "DM" + dl) || { id: "DM" + dl, pool: "demo", login: dl, first_seen_at: now }, { status: "client", account_id: a.id, client_id: a.client_id, lead_id: a.lead_id || null, op_id: op.id }));
      }
      if (spare) { op.reuse_login = spare.login; op.command = "user/update (spare login)"; op.request.reuse_login = spare.login; Object.assign(spare, { status: "reserved", reserved_for: a.id, reserved_at: now }); store.put("mt5_unlinked", spare); }
      Object.assign(a, { status: "creating", approved_by: u.id, approved_at: now, mt5_error: "", mt5_error_at: null });
      store.put("accounts", a); store.put("mt5_ops", op);
      return { account: pubAccount(a), op: opRequest(op) };
    }
    /* ---------- Spare MT5 logins: a login opened by mistake (e.g. a duplicate) is emptied-checked, locked and kept for the
       next client, because Absel Global's login range is limited. The next live account approval reuses it (user/update +
       new passwords) instead of taking a new login. A spare is an mt5_unlinked line with status "spare". */
    const spareLogins = () => store.all("mt5_unlinked").filter(z => z.status === "spare").sort((p, q) => Number(p.login) - Number(q.login));
    function listSpareLogins(u) { need(u, x => isOps(x) || isKyc(x)); return store.all("mt5_unlinked").filter(z => ["spare", "reserved"].includes(z.status) || (z.reused && z.status === "linked")).sort((p, q) => Number(p.login) - Number(q.login)).map(z => Object.assign({}, z, { by_name: z.spare_by ? userName(z.spare_by) : "" })); }
    // step 1 (before the server checks MT5): what is being released
    function mt5SparePrepare(u, d = {}) {
      need(u, isOps, "Only operations or an admin can release an MT5 login."); if (mt5Mode() !== "api") throw new CrmError("MT5 isn't connected. Do it in MT5 Manager.");
      const reason = clean(d.reason, 300); if (reason.length < 5) throw new CrmError("Give the reason (at least 5 characters).", 422, { reason: "Required" });
      let login = String(d.login || "").replace(/\D/g, ""), a = null;
      if (d.account_id) { a = store.get("accounts", d.account_id); if (!a || a.status !== "open" || !a.login) throw new CrmError("Only an open account with an MT5 login can be released."); login = a.login; }
      if (!loginOk(login)) throw new CrmError("Enter an MT5 login in Absel Global's range.");
      const linked = store.all("accounts").find(z => z.login === login && z.status !== "rejected");
      if (linked && (!a || linked.id !== a.id)) throw new CrmError(`Login ${login} belongs to an account in the client area. Release it from that client's page.`);
      const ul = store.get("mt5_unlinked", "UL" + login); if (ul && ["spare", "reserved"].includes(ul.status)) throw new CrmError(`Login ${login} is already a spare.`);
      return { login, account_id: a ? a.id : null, reason };
    }
    // step 2 (after MT5 confirmed it is empty and it was locked with unknown passwords)
    function mt5SpareDone(u, d, info = {}) {
      need(u, isOps); const login = String(d.login), now = nowIso();
      if (d.account_id) { const a = store.get("accounts", d.account_id);
        if (a && a.login === login) { Object.assign(a, { status: "released", released_login: login, login: "", pw_once: null, released_at: now, released_by: u.id, released_reason: d.reason }); delete a.pw_mail; store.put("accounts", a);
          const x = store.get("clients", a.client_id); if (x) portalLog(x, `MT5 login ${login} released (${d.reason}). It will be reused for another client`, { by: u }); } }
      const id = "UL" + login, cur = store.get("mt5_unlinked", id) || { id, login, first_seen_at: now };
      Object.assign(cur, { status: "spare", spare_at: now, spare_by: u.id, spare_reason: d.reason, from_account: d.account_id || null, group: info.group || cur.group || "", name: "Spare login", balance: 0, equity: 0, account_id: null, client_id: null });
      store.put("mt5_unlinked", cur);
      logSecurity(u, "mt5_login_spare", null, { username: login, detail: `MT5 login ${login} kept as a spare for the next client: ${d.reason}` });
      return cur;
    }
    function mt5SpareRemove(u, login) {
      need(u, isOps); const z = store.get("mt5_unlinked", "UL" + String(login)); if (!z || z.status !== "spare") throw new CrmError("That login isn't a spare.");
      Object.assign(z, { status: "ignored", ignored_reason: "Removed from spare logins", ignored_by: u.id, ignored_at: nowIso() }); store.put("mt5_unlinked", z);
      logSecurity(u, "mt5_login_spare_removed", null, { username: String(login) }); return z;
    }
    // Another account like this one for the same client: a pending request, or one opened in the last 7 days
    function dupAccountFor(a) {
      const others = store.all("accounts").filter(z => z.id !== a.id && z.client_id === a.client_id && z.kind === a.kind && z.type === a.type);
      const pend = others.find(z => ["requested", "creating"].includes(z.status)); if (pend) return `the client has another ${a.type_name} ${a.kind} request waiting (${pend.id})`;
      const recent = others.find(z => z.status === "open" && nowMs() - Date.parse(z.opened_at || z.created_at) < 7 * 864e5); if (recent) return `the client already got a ${a.type_name} ${a.kind} account ${recent.login} on ${localDay(recent.opened_at || recent.created_at)}`;
      return "";
    }
    // secret = the main password the server generated (shown once to the client, then erased). The investor password is never kept.
    function accountCreated(op, res, secret, by) {
      const a = store.get("accounts", op.account_id);
      const failed = msg => { if (op.demo_login && !op.login) { const z = store.get("mt5_unlinked", "DM" + op.demo_login); if (z && z.status === "client" && z.account_id === a.id && !z.created) { z.status = "unused"; delete z.account_id; store.put("mt5_unlinked", z); } }
        if (op.reuse_login) { const sp = store.get("mt5_unlinked", "UL" + op.reuse_login); if (sp && sp.status === "reserved" && sp.reserved_for === a.id) { sp.status = "spare"; delete sp.reserved_for; store.put("mt5_unlinked", sp); } }
        if (a.status === "creating") a.status = "requested"; a.mt5_error = msg; a.mt5_error_at = nowIso(); store.put("accounts", a);
        opsUsers().forEach(z => notify(z.id, `⚠️ MT5 ${a.kind} account for ${op.name} not created: ${msg}`, a.lead_id, "ops")); return { ok: false, account: pubAccount(a) }; };
      if (op.status !== "done") return failed(op.status === "unknown" ? (op.error || "MT5 didn't confirm the new account.") + " Retry looks for it in MT5 before creating another." : op.error);
      if (!["creating", "requested"].includes(a.status)) return { ok: true, account: pubAccount(a) };
      const login = String(res.login || "");
      if (store.all("accounts").some(z => z.login === login && z.id !== a.id && z.status !== "rejected")) return failed(`MT5 returned login ${login}, which is already linked to another account. Check MT5 Manager.`);
      op.login = login; store.put("mt5_ops", op);
      if (op.demo_login) { const z = store.get("mt5_unlinked", "DM" + login); if (z) { Object.assign(z, { status: "client", account_id: a.id, client_id: a.client_id, lead_id: a.lead_id || null, created: true, linked_at: nowIso(), given_at: nowIso(), amount: Number(res.demo_funded) || 0, leverage: op.leverage, name: op.name, group: op.group, last_access: null, last_trade_at: null, checked_at: null, uses: (z.uses || 0) + 1 }); store.put("mt5_unlinked", z); } }
      { const sp = store.get("mt5_unlinked", "UL" + login); if (sp && ["spare", "reserved"].includes(sp.status)) Object.assign(sp, { status: "linked", linked_at: nowIso(), account_id: a.id, client_id: a.client_id, reused: true }) && store.put("mt5_unlinked", sp); }
      Object.assign(a, { status: "open", login, server: portalCfg().default_server, group: clean(res.group || op.group, 80), leverage: op.leverage, opened_at: nowIso(), opened_by: op.by, pw_once: secret ? String(secret).slice(0, 60) : null, pw_set_at: secret ? nowIso() : null, pw_verified: res.pw_verified === undefined ? null : res.pw_verified, pw_fixed: !!res.pw_fixed,
        mt5_created: { op_id: op.id, at: nowIso(), comment: op.comment, found_existing: !!res.found_existing }, mt5_error: "", mt5_error_at: null, balance: 0, balance_at: null }); // starts empty; the sync shows what MT5 holds
      if (op.demo_login) { a.balance = Number(res.demo_funded) || 0; a.demo_funded = Number(res.demo_funded) || 0; if (a.demo_balance && !res.demo_funded) mt5Alert(`Demo ${login} for ${op.name}: created, but the $${a.demo_balance} practice balance wasn't added${res.demo_fund_error ? " (" + res.demo_fund_error + ")" : ""}. Add it in MT5 Manager.`); }
      store.put("accounts", a);
      if (res.pw_fixed) portalLog(store.get("clients", a.client_id), `MT5 didn't take the first password of ${login}; it was set again and checked in MT5`, { by });
      if (!secret && res.pw_problem) opsUsers().forEach(z => notify(z.id, `🔑 MT5 account ${login}: ${res.pw_problem} No password was sent to the client.`, a.lead_id, "ops"));
      else if (!secret) opsUsers().forEach(z => notify(z.id, `🔑 MT5 account ${login} was found already created. Reset its password in MT5 Manager and give the client a new one (New password).`, a.lead_id, "ops"));
      portalLog(store.get("clients", a.client_id), `${a.kind === "live" ? "Live" : "Demo"} account ${login} created in MT5 (${a.group})`, { by });
      return Object.assign({ ok: true }, { account: accountOpened(by, a, { mail: true }) });
    }
    // Leverage change on an open account: an operations action, checked against the type's list, with an audit entry
    function mt5Leverage(u, id, leverage) {
      need(u, isOps, "Only operations can change leverage.");
      const a = store.get("accounts", id); if (!a || a.status !== "open") throw new CrmError("Choose an open account.");
      const t = portalCfg().account_types.find(z => z.id === a.type) || {}, lev = Number(leverage);
      if (!arr(t.leverages).map(Number).includes(lev)) throw new CrmError("Choose one of the leverages allowed for " + (t.name || "this account type") + ": " + arr(t.leverages).map(v => "1:" + v).join(", "), 422, { leverage: "Not allowed" });
      if (lev === Number(a.leverage)) throw new CrmError("It's already 1:" + lev + ".");
      if (!mt5Accounts()) { const before = a.leverage; a.leverage = lev; store.put("accounts", a); portalLog(store.get("clients", a.client_id), `Leverage on ${a.login} changed from 1:${before} to 1:${lev} (recorded; done in MT5 Manager)`, { by: u }); return { account: pubAccount(a), op: null }; }
      if (!loginOk(a.login)) throw new CrmError("This account has no MT5 login.");
      const op = { id: newId("MO"), kind: "leverage", command: "user/update", account_id: a.id, login: a.login, leverage: lev, before: a.leverage, status: "sending", attempt: 1, by: u.id, request: { login: a.login, leverage: lev }, created_at: nowIso(), finished_at: null };
      store.put("mt5_ops", op); return { account: pubAccount(a), op: opRequest(op) };
    }
    function leverageDone(op, res, by) {
      const a = store.get("accounts", op.account_id); if (op.status !== "done") return { ok: false, account: pubAccount(a), error: op.error };
      a.leverage = op.leverage; store.put("accounts", a);
      portalLog(store.get("clients", a.client_id), `Leverage on ${a.login} changed in MT5 from 1:${op.before} to 1:${op.leverage}`, { by });
      return { ok: true, account: pubAccount(a) };
    }

    /* ---------- MT5 money: balance and credit, in and out (approved operations only) ----------
       Switched on by an admin (Client area settings → MT5 → Post money in MT5). Every operation is a line in mt5_ops with
       who asked, who approved, the reason, the MT5 comment and the deal ticket. Above the limit (default $500) a second
       person — an admin who didn't submit it — must approve before anything is sent. The comment is unique per operation
       (ADJ / CREDIT / DEP / WD + reference) so a lost MT5 answer is resolved by finding the deal, never by sending again. */
    const mt5Money = () => mt5Mode() === "api" && !!mt5Cfg().money_enabled;
    const moneyLimit = () => { const v = Number(mt5Cfg().money_second_over); return Number.isFinite(v) && v >= 0 ? v : 500; };
    const needMoney = () => { if (!mt5Money()) throw new CrmError(mt5Mode() !== "api" ? "MT5 is in manual mode. Do it in MT5 Manager." : "MT5 money posting is switched off (Client area settings → MT5)."); };
    // Balance deposits / withdrawals entered in the back office (no client request): always two different admins (Dec 23).
    // Credit: one more admin above the limit, as before. The person who entered it counts if they are an admin.
    const adminsNeeded = op => op.type === "balance" ? 2 : op.amount > moneyLimit() ? 2 : 0;
    const adminsSoFar = op => new Set(arr(op.approvals).filter(z => z.role === "admin").map(z => z.by)).size;
    const needsMoreAdmins = op => adminsNeeded(op) > 0 && adminsSoFar(op) < adminsNeeded(op);
    const MONEY_LABEL = { balance_in: "Balance deposit", balance_out: "Balance withdrawal", credit_in: "Credit given", credit_out: "Credit removed" };
    const moneyLabel = o => o.bonus_back ? (o.expiry ? "Bonus expired" : "Bonus taken back") : o.campaign_id ? (CAMP_KIND[campKind(campaignsAll().find(c => c.id === o.campaign_id) || {})] || "Bonus") : MONEY_LABEL[o.type + "_" + o.direction] || "Money";
    function pubMoneyOp(o) { const a = store.get("accounts", o.account_id), x = a && store.get("clients", a.client_id);
      const out = Object.assign({}, o); delete out.otp_hash; delete out.otp_salt;
      return Object.assign(out, { label: moneyLabel(o), by_name: o.by === SYSTEM.id ? "System" : userName(o.by), client: x ? { id: x.id, name: x.first_name + " " + x.last_name } : null,
        approvals: arr(o.approvals).map(z => Object.assign({}, z, { name: userName(z.by) })), needs_second: o.status === "awaiting_approval", admins_needed: o.payment_id || o.campaign_id || o.bonus_back ? 0 : adminsNeeded(o), admins_so_far: adminsSoFar(o) }); }
    // A manual operation from the back office. d: { account_id, type: balance|credit, direction: in|out, amount, reason, tell_client }
    function mt5MoneyRequest(u, d = {}) {
      need(u, isOps, "Only operations or an admin can move money in MT5."); needMoney();
      const a = store.get("accounts", d.account_id); if (!a || a.status !== "open" || a.kind !== "live") throw new CrmError("Choose an open live account.");
      if (!loginOk(a.login)) throw new CrmError("This account has no MT5 login.");
      const type = d.type === "credit" ? "credit" : d.type === "balance" ? "balance" : null, dir = d.direction === "out" ? "out" : d.direction === "in" ? "in" : null;
      if (!type || !dir) throw new CrmError("Choose balance or credit, and in or out.");
      const amount = money2(d.amount); if (!(amount > 0) || amount > 1000000) throw new CrmError("Enter an amount between $0.01 and $1,000,000.", 422, { amount: "Invalid" });
      const reason = clean(d.reason, 300); if (reason.length < 5) throw new CrmError("Give the reason (at least 5 characters). It is kept in the audit log.", 422, { reason: "Required" });
      const otpTo = (mt5Cfg().money_otp_email || u.email || "").trim(); if (!EMAIL_RE.test(otpTo)) throw new CrmError("No email to send the confirmation code to. An admin must set it in Client area settings → MT5, or add an email to your user.");
      const recent = store.all("mt5_ops").find(o => o.kind === "money" && o.account_id === a.id && o.type === type && o.direction === dir && o.amount === amount && !["failed", "rejected", "expired"].includes(o.status) && nowMs() - Date.parse(o.created_at) < 120000);
      if (recent && !d.confirm_repeat) throw new CrmError(`The same ${MONEY_LABEL[type + "_" + dir].toLowerCase()} of $${amount} on ${a.login} was entered ${Math.round((nowMs() - Date.parse(recent.created_at)) / 1000)} s ago. Tick “Yes, this is a second one” to send it again.`, 409);
      const id = newId("MO"), now = nowIso(), second = amount > moneyLimit();
      const op = { id, kind: "money", command: "trade/balance", account_id: a.id, login: a.login, type, direction: dir, amount, signed: dir === "out" ? -amount : amount,
        comment: (type === "credit" ? "CREDIT " : "ADJ ") + id, reason, tell_client: !!d.tell_client, payment_id: null, approvals: [{ by: u.id, at: now, role: u.role }],
        status: "awaiting_otp", attempt: 1, by: u.id, request: { login: a.login, type, amount: dir === "out" ? -amount : amount }, created_at: now, finished_at: null };
      const code = newOtp(op, otpTo);
      store.put("mt5_ops", op);
      logSecurity(u, "mt5_money_requested", null, { username: String(a.login), detail: `${MONEY_LABEL[type + "_" + dir]} $${amount} on ${a.login}: ${reason}. Code sent to ${otpTo}` });
      return { op: null, money: pubMoneyOp(op), otp: otpMail(op, code) };
    }
    /* Email code: every manual operation is confirmed with a 6-digit code sent to the MT5 money email (an admin's), with the
       operation's details. Only a hash is kept; 10 minutes, 5 tries, at most 3 sends. Nothing goes to MT5 before it. */
    const otpHash = (op, code) => require("crypto").createHash("sha256").update(op.id + ":" + op.otp_salt + ":" + String(code)).digest("hex");
    function newOtp(op, to) {
      const code = String(require("crypto").randomInt(0, 1000000)).padStart(6, "0");
      op.otp_salt = require("crypto").randomBytes(12).toString("hex"); op.otp_hash = otpHash(op, code); op.otp_to = to;
      op.otp_exp = new Date(nowMs() + 10 * 60000).toISOString(); op.otp_tries = 0; op.otp_sends = (op.otp_sends || 0) + 1; op.otp_sent_at = nowIso();
      return code;
    }
    function otpMail(op, code) {
      const a = store.get("accounts", op.account_id), x = a && store.get("clients", a.client_id), label = MONEY_LABEL[op.type + "_" + op.direction];
      return { to: op.otp_to, code, subject: `MT5 money code: ${label} $${op.amount.toLocaleString("en-US")} on ${op.login}`, preheader: "Confirmation code for an MT5 money operation",
        body: `Confirmation code: ${code}

Someone in the back office wants to send this to MT5:

Operation: ${label} (${op.type === "credit" ? "credit, not withdrawable" : "balance, the client's money"})
Amount: ${op.direction === "out" ? "−" : "+"}$${op.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
MT5 account: ${op.login}
Client: ${x ? x.first_name + " " + x.last_name + " (" + x.email + ")" : "—"}
Reason: ${op.reason}
Entered by: ${userName(op.by)}
Time: ${new Date(op.created_at).toUTCString()}
MT5 comment: ${op.comment}
${adminsNeeded(op) ? "\n" + (op.type === "balance" ? "Balance deposits and withdrawals need two different admins" : "Above $" + moneyLimit() + ", two different admins are needed") + " (the person who entered it counts if they are an admin). Nothing goes to MT5 before that.\n" : ""}
The code is valid for 10 minutes. Only give it to the person who entered this if you agree with it. If you don't recognise it, don't share the code and check the security log.` };
    }
    function mt5MoneyConfirmOtp(u, id, code) {
      need(u, isOps); needMoney();
      const op = store.get("mt5_ops", id); if (!op || op.kind !== "money") throw new CrmError("Operation not found.", 404);
      if (op.status !== "awaiting_otp") throw new CrmError("This operation isn't waiting for a code (" + op.status + ").");
      if (op.by !== u.id) throw new CrmError("Only the person who entered it can enter the code.", 403);
      if (Date.parse(op.otp_exp) < nowMs()) { Object.assign(op, { status: "expired", finished_at: nowIso(), otp_hash: null }); store.put("mt5_ops", op); throw new CrmError("The code has expired. Nothing was sent. Enter the operation again."); }
      const c = String(code || "").replace(/\D/g, "");
      if (c.length !== 6 || otpHash(op, c) !== op.otp_hash) {
        op.otp_tries = (op.otp_tries || 0) + 1;
        if (op.otp_tries >= 5) { Object.assign(op, { status: "expired", finished_at: nowIso(), otp_hash: null, error: "5 wrong codes" }); store.put("mt5_ops", op); logSecurity(u, "mt5_money_otp_failed", null, { username: String(op.login), detail: `${op.id}: 5 wrong codes, cancelled` }); throw new CrmError("5 wrong codes: the operation was cancelled. Nothing was sent."); }
        store.put("mt5_ops", op); throw new CrmError(`Wrong code. ${5 - op.otp_tries} tries left.`, 422, { code: "Wrong" });
      }
      Object.assign(op, { otp_hash: null, otp_salt: null, otp_ok_at: nowIso() });
      const a = store.get("accounts", op.account_id), x = a && store.get("clients", a.client_id), label = MONEY_LABEL[op.type + "_" + op.direction];
      logSecurity(u, "mt5_money_otp_ok", null, { username: String(op.login), detail: `${op.id}: code confirmed (sent to ${op.otp_to})` });
      if (needsMoreAdmins(op)) { op.status = "awaiting_approval"; store.put("mt5_ops", op);
        const left = adminsNeeded(op) - adminsSoFar(op);
        if (x) portalLog(x, `${label} of $${op.amount} on ${op.login} entered by ${userName(u.id)}, waiting for ${left === 1 ? "an admin's approval" : left + " admins' approvals"}`, { by: u });
        store.all("users").filter(z => z.active !== false && z.role === "admin" && z.id !== u.id).forEach(z => notify(z.id, `✍️ Approve in MT5 money: ${label.toLowerCase()} $${op.amount} on ${op.login}${x ? " · " + x.first_name + " " + x.last_name : ""} (by ${userName(u.id)})`, a && a.lead_id, "ops"));
        return { op: null, money: pubMoneyOp(op) }; }
      op.status = "sending"; store.put("mt5_ops", op);
      return { op: opRequest(op), money: pubMoneyOp(op) };
    }
    function mt5MoneyResendOtp(u, id) {
      need(u, isOps); needMoney();
      const op = store.get("mt5_ops", id); if (!op || op.kind !== "money" || op.status !== "awaiting_otp") throw new CrmError("This operation isn't waiting for a code.");
      if (op.by !== u.id) throw new CrmError("Only the person who entered it can ask for a new code.", 403);
      if (nowMs() - Date.parse(op.otp_sent_at) < 60000) throw new CrmError("A code was sent less than a minute ago. Check the inbox (and spam).", 429);
      if ((op.otp_sends || 0) >= 3) throw new CrmError("3 codes were already sent. Enter the operation again.", 429);
      const code = newOtp(op, (mt5Cfg().money_otp_email || op.otp_to).trim()); store.put("mt5_ops", op);
      return { money: pubMoneyOp(op), otp: otpMail(op, code) };
    }
    // Second approval: an admin who didn't submit it. Approving sends it to MT5 straight away.
    function mt5MoneyApprove(u, id) {
      if (!u || u.role !== "admin") throw new CrmError("Only an admin can give the second approval.", 403); needMoney();
      const op = store.get("mt5_ops", id); if (!op || op.kind !== "money") throw new CrmError("Operation not found.", 404);
      if (op.status !== "awaiting_approval") throw new CrmError("This operation is no longer waiting for approval (" + op.status + ").");
      if (arr(op.approvals).some(z => z.by === u.id)) throw new CrmError("You entered or already approved this. Another admin must approve it.");
      op.approvals = arr(op.approvals).concat([{ by: u.id, at: nowIso(), role: u.role }]);
      logSecurity(u, "mt5_money_approved", null, { username: String(op.login), detail: `${MONEY_LABEL[op.type + "_" + op.direction]} $${op.amount} on ${op.login} (${op.id}), admin approval ${adminsSoFar(op)} of ${adminsNeeded(op)}` });
      if (needsMoreAdmins(op)) { store.put("mt5_ops", op); const a = store.get("accounts", op.account_id);
        store.all("users").filter(z => z.active !== false && z.role === "admin" && !arr(op.approvals).some(y => y.by === z.id)).forEach(z => notify(z.id, `✍️ One more admin approval needed in MT5 money: ${MONEY_LABEL[op.type + "_" + op.direction].toLowerCase()} $${op.amount} on ${op.login}`, a && a.lead_id, "ops"));
        return { op: null, money: pubMoneyOp(op) }; }
      op.status = "sending"; store.put("mt5_ops", op);
      return { op: opRequest(op), money: pubMoneyOp(op) };
    }
    function mt5MoneyReject(u, id, why) {
      need(u, isOps); const op = store.get("mt5_ops", id); if (!op || op.kind !== "money" || op.payment_id) throw new CrmError("Operation not found.", 404);
      if (op.status !== "awaiting_approval") throw new CrmError("Only an operation waiting for approval can be rejected.");
      const reason = clean(why, 300); if (!reason) throw new CrmError("Say why.", 422, { reason: "Required" });
      Object.assign(op, { status: "rejected", rejected_by: u.id, rejected_at: nowIso(), reject_reason: reason, finished_at: nowIso() }); store.put("mt5_ops", op);
      const a = store.get("accounts", op.account_id), x = a && store.get("clients", a.client_id);
      if (x) portalLog(x, `${MONEY_LABEL[op.type + "_" + op.direction]} of $${op.amount} on ${op.login} not approved by ${userName(u.id)}: ${reason}`, { by: u });
      if (op.by !== u.id) notify(op.by, `❌ ${MONEY_LABEL[op.type + "_" + op.direction]} $${op.amount} on ${op.login} was not approved: ${reason}`, a && a.lead_id, "ops");
      logSecurity(u, "mt5_money_rejected", null, { username: String(op.login), detail: `${op.id}: ${reason}` });
      return pubMoneyOp(op);
    }
    // Retry a failed send, or "Check MT5 again" for one whose answer was lost. Both look for the deal by its comment first.
    function mt5MoneyRetry(u, id) {
      need(u, isOps); needMoney(); const op = store.get("mt5_ops", id); if (!op || op.kind !== "money") throw new CrmError("Operation not found.", 404);
      if (op.status === "unknown" || op.status === "sending") return Object.assign(opRequest(op), { check_only: true });
      if (op.status !== "failed") throw new CrmError("Only a failed operation can be retried.");
      if (op.payment_id) { const p = store.get("payments", op.payment_id); if (!p || !OPEN_PAY.includes(p.status)) throw new CrmError("The client request is closed; nothing to retry."); p.posting = op.id; delete p.mt5_post_error; store.put("payments", p); }
      Object.assign(op, { status: "sending", attempt: (op.attempt || 1) + 1, check_first: true, retried_by: u.id, error: null }); store.put("mt5_ops", op);
      return opRequest(op);
    }

    /* ---------- Joining bonus campaigns: $X credit for every new live MT5 account ----------
       Marketing (or an admin) creates a campaign; every live account opened while it is active gets a claim (one per client
       per campaign). An approver (admin, operations, marketing manager) approves claims — one or many at once — and each is
       posted in MT5 as credit (type 3, comment "JOINBONUS <id>"). The campaign itself is the authorisation: no email code,
       no second approval per claim. Campaigns live in settings; claims are mt5_ops of kind "money" with a campaign_id. */
    const canCampaign = u => isAdmin(u) || u.role === "marketing_manager";
    const campKind = c => c.kind || "joining", CAMP_KIND = { joining: "Joining bonus", ftd: "FTD bonus", redeposit: "Deposit bonus" };
    const canApproveBonus = u => isOps(u) || u.role === "marketing_manager";
    const campaignsAll = () => arr(settings().bonus_campaigns);
    const inWindow = (c, iso) => { const d = localDay(iso || nowIso()); return (!c.starts_on || d >= c.starts_on) && (!c.ends_on || d <= c.ends_on); };
    function pubCampaign(c) { const cl = store.all("mt5_ops").filter(o => o.campaign_id === c.id), n = st => cl.filter(o => st.includes(o.status)).length;
      return Object.assign({}, c, { created_by_name: userName(c.created_by), claims: { total: cl.length, to_approve: n(["eligible"]), credited: n(["done"]), failed: n(["failed", "unknown"]), rejected: n(["rejected"]) },
        credited_amount: money2(sum(cl.filter(o => o.status === "done").map(o => o.amount))), running: c.status === "active" && inWindow(c), kind: campKind(c), kind_label: CAMP_KIND[campKind(c)], expiry_mode: c.expiry_mode || "never", expiry_text: expiryText(c),
        taken_back: money2(sum(store.all("mt5_ops").filter(o => o.bonus_back && o.status === "done").map(o => sum(arr(o.from).filter(f => f.campaign_id === c.id).map(f => f.amount))))) }); }
    function listBonusCampaigns(u) { need(u, x => canCampaign(x) || canApproveBonus(x) || isMkt(x)); return { money: mt5Money(), rows: campaignsAll().map(pubCampaign).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) }; }
    function saveBonusCampaign(u, d = {}) {
      need(u, canCampaign, "Only an admin or the marketing manager can create bonus campaigns.");
      const s = settings(), list = campaignsAll().slice(), cur = d.id ? list.find(c => c.id === d.id) : null; if (d.id && !cur) throw new CrmError("Campaign not found.", 404);
      const name = clean(d.name, 80); if (!name) throw new CrmError("Give the campaign a name.", 422, { name: "Required" });
      const kind = cur ? campKind(cur) : ["ftd", "redeposit"].includes(d.kind) ? d.kind : "joining";
      let percent = null, max_per_deposit = null, amount;
      if (kind === "joining") { amount = money2(d.amount); if (!(amount > 0) || amount > 1000) throw new CrmError("The bonus must be between $1 and $1,000.", 422, { amount: "Invalid" }); }
      else { percent = Math.round(Number(d.percent) * 100) / 100; if (!(percent > 0) || percent > 200) throw new CrmError("The bonus must be between 1% and 200% of the deposit.", 422, { percent: "Invalid" });
        max_per_deposit = money2(d.max_per_deposit); if (!(max_per_deposit > 0) || max_per_deposit > 100000) throw new CrmError("Enter the maximum bonus per deposit.", 422, { max_per_deposit: "Invalid" });
        amount = max_per_deposit;
        if (cur && (percent !== cur.percent || max_per_deposit !== cur.max_per_deposit) && store.all("mt5_ops").some(o => o.campaign_id === cur.id)) throw new CrmError("The percentage and maximum can't change once claims exist. End this campaign and create a new one."); }
      const day = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "";
      const starts_on = day(d.starts_on) || localDay(nowIso()), ends_on = day(d.ends_on); if (ends_on && ends_on < starts_on) throw new CrmError("The end date is before the start date.", 422, { ends_on: "Invalid" });
      const status = ["draft", "active", "paused", "ended"].includes(d.status) ? d.status : cur ? cur.status : "draft";
      if (kind === "joining" && cur && cur.status !== "draft" && amount !== cur.amount && store.all("mt5_ops").some(o => o.campaign_id === cur.id)) throw new CrmError("The amount can't change once claims exist. End this campaign and create a new one.");
      // credit expiry: never (default), N days after the credit is given, or on a fixed date
      const expiry_mode = ["never", "days", "date"].includes(d.expiry_mode) ? d.expiry_mode : cur && cur.expiry_mode ? cur.expiry_mode : "never";
      let expiry_days = null, expiry_date = "";
      if (expiry_mode === "days") { expiry_days = Math.round(Number(d.expiry_days)); if (!(expiry_days >= 1 && expiry_days <= 3650)) throw new CrmError("Enter after how many days the credit expires (1 to 3650).", 422, { expiry_days: "Invalid" }); }
      if (expiry_mode === "date") { expiry_date = day(d.expiry_date); if (!expiry_date) throw new CrmError("Choose the date the credit expires.", 422, { expiry_date: "Required" }); }
      const c = Object.assign(cur || { id: newId("JB"), created_by: u.id, created_at: nowIso() }, { kind, percent, max_per_deposit, name, amount, starts_on, ends_on, status, expiry_mode, expiry_days, expiry_date, max_claims: Math.max(0, Math.round(Number(d.max_claims) || 0)),
        require_kyc: d.require_kyc !== undefined ? !!d.require_kyc : cur ? cur.require_kyc : true, tell_client: d.tell_client !== undefined ? !!d.tell_client : cur ? cur.tell_client !== false : true, terms: clean(d.terms, 1500), updated_at: nowIso(), updated_by: u.id });
      if (!cur) list.push(c);
      s.bonus_campaigns = list; store.put("settings", s);
      logSecurity(u, "bonus_campaign_saved", null, { detail: `${CAMP_KIND[kind]} campaign “${c.name}”: ${kind === "joining" ? "$" + c.amount : c.percent + "% up to $" + c.max_per_deposit + " per deposit"} credit, ${c.status}, ${c.starts_on} to ${c.ends_on || "open"}${c.max_claims ? ", max " + c.max_claims : ""}, credit expires: ${expiryText(c)}` });
      return pubCampaign(c);
    }
    // One claim per client per campaign, for live accounts opened while the campaign runs (limit: max_claims)
    function bonusClaimsFor(a, only) {
      if (!a || a.kind !== "live" || a.status !== "open" || !loginOk(a.login)) return [];
      const out = [];
      campaignsAll().filter(c => campKind(c) === "joining" && c.status === "active" && (!only || c.id === only) && inWindow(c, a.opened_at || a.created_at)).forEach(c => {
        const cl = store.all("mt5_ops").filter(o => o.campaign_id === c.id);
        if (cl.some(o => o.client_id === a.client_id && o.status !== "rejected")) return;
        if (c.max_claims && cl.filter(o => o.status !== "rejected").length >= c.max_claims) return;
        const x = store.get("clients", a.client_id), id = newId("MO");
        const op = { id, kind: "money", command: "trade/balance", account_id: a.id, client_id: a.client_id, login: a.login, type: "credit", direction: "in", amount: c.amount, signed: c.amount,
          comment: "JOINBONUS " + id, reason: `Joining bonus: ${c.name}`, tell_client: c.tell_client !== false, payment_id: null, campaign_id: c.id, approvals: [], status: "eligible", attempt: 1, by: SYSTEM.id,
          request: { login: a.login, type: "credit", amount: c.amount }, created_at: nowIso(), finished_at: null };
        store.put("mt5_ops", op); out.push(op);
        if (x) portalLog(x, `Eligible for the joining bonus “${c.name}” ($${c.amount} credit) on ${a.login}. Waiting for approval`, { by: SYSTEM });
        store.all("users").filter(z => z.active !== false && (canApproveBonus(z))).forEach(z => notify(z.id, `🎁 Joining bonus to approve: $${c.amount} credit on ${a.login}${x ? " · " + x.first_name + " " + x.last_name : ""}`, a.lead_id, "bonus"));
      });
      return out;
    }
    // "Find eligible accounts": live accounts opened in the campaign's dates that have no claim yet (e.g. opened before it was switched on)
    function scanBonusCampaign(u, id) {
      need(u, x => canCampaign(x) || canApproveBonus(x)); const c = campaignsAll().find(z => z.id === id); if (!c) throw new CrmError("Campaign not found.", 404);
      if (c.status !== "active") throw new CrmError("Activate the campaign first.");
      if (campKind(c) !== "joining") throw new CrmError("Deposit bonuses are added when a deposit is completed.");
      let n = 0; store.all("accounts").filter(a => a.kind === "live" && a.status === "open").sort((a, b) => String(a.opened_at || a.created_at).localeCompare(String(b.opened_at || b.created_at))).forEach(a => { n += bonusClaimsFor(a, c.id).length; });
      return { added: n, campaign: pubCampaign(c) };
    }
    /* ---------- FTD bonus and Deposit bonus (bonus_campaigns kind "ftd" / "redeposit") ----------
       When a deposit is completed: the client's first deposit gets the FTD bonus, every later deposit the Deposit bonus —
       percent of the deposit, at most max_per_deposit, as MT5 credit (not withdrawable). Each is a claim waiting for approval,
       like the joining bonus. When a withdrawal goes out, bonus credit equal to the amount withdrawn (up to what is left of these
       bonuses on that account) is taken back from MT5 automatically. */
    function depositBonusFor(p) {
      if (!p || p.type !== "deposit" || p.status !== "completed") return [];
      const a = store.get("accounts", p.account_id), x = store.get("clients", p.client_id); if (!a || a.kind !== "live" || !loginOk(a.login) || !x) return [];
      const first = !store.all("payments").some(z => z.client_id === p.client_id && z.id !== p.id && z.type === "deposit" && z.status === "completed" && String(z.completed_at || "") <= String(p.completed_at || "9"));
      const kind = first ? "ftd" : "redeposit", out = [];
      campaignsAll().filter(c => campKind(c) === kind && c.status === "active" && inWindow(c, p.completed_at)).forEach(c => {
        const cl = store.all("mt5_ops").filter(o => o.campaign_id === c.id);
        if (cl.some(o => o.dep_payment_id === p.id)) return;
        if (kind === "ftd" && cl.some(o => o.client_id === p.client_id && o.status !== "rejected")) return;
        if (c.max_claims && cl.filter(o => o.status !== "rejected").length >= c.max_claims) return;
        const amt = money2(Math.min(Number(p.amount) * c.percent / 100, c.max_per_deposit)); if (!(amt >= 0.01)) return;
        const id = newId("MO"), op = { id, kind: "money", command: "trade/balance", account_id: a.id, client_id: a.client_id, login: a.login, type: "credit", direction: "in", amount: amt, signed: amt,
          comment: (kind === "ftd" ? "FTDBONUS " : "DEPBONUS ") + id, reason: `${c.name}: ${c.percent}% of deposit ${p.reference} ($${money2(p.amount)})`, tell_client: c.tell_client !== false, payment_id: null,
          campaign_id: c.id, dep_payment_id: p.id, deposit_amount: money2(p.amount), percent: Number(c.percent) || 0, approvals: [], status: "eligible", attempt: 1, by: SYSTEM.id, request: { login: a.login, type: "credit", amount: amt }, created_at: nowIso(), finished_at: null };
        store.put("mt5_ops", op); out.push(op);
        portalLog(x, `${CAMP_KIND[kind]} “${c.name}”: $${amt} credit for deposit ${p.reference}, waiting for approval`, { by: SYSTEM });
        store.all("users").filter(z => z.active !== false && canApproveBonus(z)).forEach(z => notify(z.id, `🎁 ${CAMP_KIND[kind]} to approve: $${amt} credit on ${a.login} · ${x.first_name} ${x.last_name} (deposit $${money2(p.amount)})`, a.lead_id, "bonus"));
      });
      return out;
    }
    // bonus credit still on an account, per bonus given (credited minus what take-backs already removed from it)
    function bonusPool(accountId) {
      const ops = store.all("mt5_ops").filter(o => o.kind === "money" && o.account_id === accountId), used = new Map();
      ops.filter(o => o.bonus_back && !["failed", "rejected", "cancelled"].includes(o.status)).forEach(o => arr(o.from).forEach(f => used.set(f.op_id, money2((used.get(f.op_id) || 0) + f.amount))));
      return ops.filter(o => o.campaign_id && o.status === "done").map(o => {
        const c = campaignsAll().find(z => z.id === o.campaign_id) || {}, kind = campKind(c);
        const pct = Number(o.percent) > 0 ? Number(o.percent) : Number(c.percent) > 0 ? Number(c.percent) : 100;
        return { op: o, kind, pct, left: money2(Number(o.amount) - (used.get(o.id) || 0)) };
      }).filter(g => ["joining", "ftd", "redeposit"].includes(g.kind) && g.left >= 0.01)
        .sort((x, y) => String(x.op.finished_at || x.op.created_at).localeCompare(String(y.op.finished_at || y.op.created_at)));
    }
    // What a withdrawal takes back (approved Dec 23):
    //  · joining bonus: all of it, at the first withdrawal (whatever other bonuses there are)
    //  · FTD / Deposit bonus: withdrawal × the bonus %, oldest bonus first, each only down to $0; the part of the withdrawal a
    //    bonus doesn't cover moves on to the next one. Real balance is never touched here (the withdrawal itself debits it).
    function bonusBackPlan(accountId, wdAmount, credit) {
      const pool = bonusPool(accountId), out = [];
      pool.filter(g => g.kind === "joining").forEach(g => out.push({ op_id: g.op.id, campaign_id: g.op.campaign_id, amount: g.left, kind: "joining" }));
      let rest = money2(wdAmount);
      pool.filter(g => g.kind !== "joining").forEach(g => {
        if (!(rest >= 0.01)) return;
        const take = money2(Math.min(g.left, rest * g.pct / 100)); if (!(take >= 0.01)) return;
        out.push({ op_id: g.op.id, campaign_id: g.op.campaign_id, amount: take, kind: g.kind, pct: g.pct });
        rest = money2(rest - take * 100 / g.pct);
      });
      // never more than the credit MT5 shows: trim from the newest part
      if (credit != null && Number(credit) >= 0) { let over = money2(sum(out.map(f => f.amount)) - Number(credit)); for (let k = out.length - 1; k >= 0 && over > 0; k--) { const cut = money2(Math.min(out[k].amount, over)); out[k].amount = money2(out[k].amount - cut); over = money2(over - cut); } }
      return out.filter(f => f.amount >= 0.01);
    }
    const expiryText = c => c.expiry_mode === "days" ? `${c.expiry_days} day${c.expiry_days === 1 ? "" : "s"} after it is credited` : c.expiry_mode === "date" ? `on ${c.expiry_date}` : "never";
    // when a bonus credit expires (ms), or null for never
    function expiresAt(c, op) {
      if (c.expiry_mode === "days" && c.expiry_days > 0) { const t = Date.parse(op.finished_at || op.created_at); return isNaN(t) ? null : t + c.expiry_days * 864e5; }
      if (c.expiry_mode === "date" && c.expiry_date) return Date.parse(c.expiry_date + "T00:00:00Z") - tz() * 60000;   // start of that day, company time
      return null;
    }
    // Expired bonus credit is removed from MT5 (what is left of it, never more than the credit MT5 shows). Real balance is never touched.
    function expireBonuses() {
      const now = nowMs(), camps = campaignsAll().filter(c => c.expiry_mode && c.expiry_mode !== "never"), out = [];
      if (!camps.length) return out;
      const accIds = new Set(store.all("mt5_ops").filter(o => o.campaign_id && o.status === "done" && camps.some(c => c.id === o.campaign_id)).map(o => o.account_id));
      for (const accId of accIds) {
        const a = store.get("accounts", accId); if (!a || a.kind !== "live" || !loginOk(a.login)) continue;
        if (store.all("mt5_ops").some(o => o.bonus_back && o.account_id === accId && ["queued", "sending", "manual", "unknown"].includes(o.status))) continue;   // one at a time
        const due = bonusPool(accId).filter(g => { const c = camps.find(z => z.id === g.op.campaign_id); const t = c && expiresAt(c, g.op); return t != null && t <= now; });
        if (!due.length) continue;
        let from = due.map(g => ({ op_id: g.op.id, campaign_id: g.op.campaign_id, amount: g.left }));
        if (a.credit != null && Number(a.credit) >= 0) { let room = money2(Number(a.credit) || 0); from = from.map(f => { const t = money2(Math.min(f.amount, room)); room = money2(room - t); return Object.assign(f, { amount: t }); }); }
        // credit already gone in MT5 (e.g. lost in trading): record the bonus as finished without sending anything
        const amt = money2(sum(from.map(f => f.amount))), names = [...new Set(due.map(g => (campaignsAll().find(c => c.id === g.op.campaign_id) || {}).name))].join(", ");
        const id = newId("MO"), op = { id, kind: "money", command: "trade/balance", account_id: a.id, client_id: a.client_id, login: a.login, type: "credit", direction: "out", amount: amt, signed: -amt,
          comment: "BONUSEXP " + id, reason: `Bonus credit expired: ${names}`.slice(0, 300), tell_client: false, payment_id: null, bonus_back: true, expiry: true, wd_payment_id: null,
          from_campaigns: [...new Set(due.map(g => g.op.campaign_id))], from: amt >= 0.01 ? from.filter(f => f.amount >= 0.01) : due.map(g => ({ op_id: g.op.id, campaign_id: g.op.campaign_id, amount: g.left })),
          approvals: [], status: amt >= 0.01 ? (mt5Money() ? "queued" : "manual") : "done", attempt: 1, by: SYSTEM.id, request: { login: a.login, type: "credit", amount: -amt }, created_at: nowIso(), finished_at: amt >= 0.01 ? null : nowIso(), note: amt >= 0.01 ? "" : "No credit left in MT5; nothing to remove" };
        if (amt < 0.01) op.amount = 0;
        store.put("mt5_ops", op); out.push(op);
        const x = store.get("clients", a.client_id); if (x && amt >= 0.01) portalLog(x, `Bonus credit expired (${names}): $${amt} ${op.status === "queued" ? "is being removed in MT5" : "to remove in MT5 Manager"}`, { by: SYSTEM });
        if (op.status === "manual") opsUsers().forEach(z => notify(z.id, `⌛ Remove $${amt} expired bonus credit on ${a.login} in MT5 Manager (${names}), then mark it done in MT5 money`, a.lead_id, "ops"));
      }
      return out;
    }
    function bonusBackFor(p) {
      if (!p || p.type !== "withdrawal") return null;
      const a = store.get("accounts", p.account_id); if (!a || a.kind !== "live" || !loginOk(a.login)) return null;
      if (store.all("mt5_ops").some(o => o.bonus_back && o.wd_payment_id === p.id)) return null;
      const from = bonusBackPlan(a.id, Number(p.amount), a.credit == null ? null : Number(a.credit) || 0);
      const amt = money2(sum(from.map(f => f.amount))); if (!(amt >= 0.01)) return null;
      const why = from.map(f => f.kind === "joining" ? `joining bonus $${f.amount} (all of it)` : `${f.kind === "ftd" ? "FTD" : "deposit"} bonus $${f.amount} (${f.pct}%)`).join(" + ");
      const id = newId("MO"), op = { id, kind: "money", command: "trade/balance", account_id: a.id, client_id: a.client_id, login: a.login, type: "credit", direction: "out", amount: amt, signed: -amt,
        comment: "BONUSBACK " + id, reason: `Bonus credit taken back: withdrawal ${p.reference} ($${money2(p.amount)}): ${why}`.slice(0, 300), tell_client: false, payment_id: null, bonus_back: true, wd_payment_id: p.id,
        from_campaigns: [...new Set(from.map(f => f.campaign_id))], from: from.map(f => ({ op_id: f.op_id, campaign_id: f.campaign_id, amount: f.amount })), approvals: [], status: mt5Money() ? "queued" : "manual", attempt: 1, by: SYSTEM.id, request: { login: a.login, type: "credit", amount: -amt }, created_at: nowIso(), finished_at: null };
      store.put("mt5_ops", op);
      const x = store.get("clients", a.client_id); if (x) portalLog(x, `Withdrawal ${p.reference}: $${amt} bonus credit ${op.status === "queued" ? "is being taken back in MT5" : "to take back in MT5 Manager"}`, { by: SYSTEM });
      if (op.status === "manual") opsUsers().forEach(z => notify(z.id, `✂️ Take back $${amt} bonus credit on ${a.login} in MT5 Manager (withdrawal ${p.reference}), then mark it done in MT5 money`, a.lead_id, "ops"));
      return op;
    }
    // the server sends queued bonus take-backs to MT5 one by one
    function takeQueuedMoney() {
      if (!mt5Money()) return [];
      return store.all("mt5_ops").filter(o => o.kind === "money" && o.status === "queued").slice(0, 20).map(o => { o.status = "sending"; store.put("mt5_ops", o); return opRequest(o); });
    }
    // operations did a "manual" take-back in MT5 Manager
    function mt5MoneyManualDone(u, id, note) {
      need(u, isOps); const o = store.get("mt5_ops", id); if (!o || o.kind !== "money" || o.status !== "manual") throw new CrmError("This operation isn't waiting to be done by hand.");
      Object.assign(o, { status: "done", finished_at: nowIso(), done_by_hand: u.id, hand_note: clean(note, 200) }); store.put("mt5_ops", o);
      logSecurity(u, "mt5_money_manual_done", null, { username: String(o.login), detail: `${o.reason} — done in MT5 Manager` }); return pubMoneyOp(o);
    }
    function listBonusClaims(u, f = {}) {
      need(u, x => canCampaign(x) || canApproveBonus(x) || isMkt(x));
      let rows = store.all("mt5_ops").filter(o => o.campaign_id); if (f.campaign_id) rows = rows.filter(o => o.campaign_id === f.campaign_id); if (f.status) rows = rows.filter(o => f.status === "problem" ? ["failed", "unknown"].includes(o.status) : o.status === f.status);
      return rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 1000).map(o => { const x = store.get("clients", o.client_id) || {}, c = campaignsAll().find(z => z.id === o.campaign_id) || {};
        return Object.assign(pubMoneyOp(o), { campaign: c.name || "", campaign_kind: campKind(c), kyc: (x.kyc || {}).status || "none", client: x.id ? { id: x.id, name: x.first_name + " " + x.last_name, email: x.email } : null }); });
    }
    // Approve many at once: each becomes a credit operation sent to MT5 (the server sends them one after another)
    function approveBonusClaims(u, ids) {
      need(u, canApproveBonus, "Only an admin, operations or the marketing manager can approve joining bonuses."); needMoney();
      const out = [], skipped = [];
      arr(ids).slice(0, 200).forEach(id => {
        const o = store.get("mt5_ops", id); if (!o || !o.campaign_id || o.status !== "eligible") return skipped.push({ id, why: "not waiting for approval" });
        const c = campaignsAll().find(z => z.id === o.campaign_id), a = store.get("accounts", o.account_id), x = store.get("clients", o.client_id);
        if (!c || c.status === "ended") return skipped.push({ id, why: "campaign ended" });
        if (!a || a.status !== "open") return skipped.push({ id, why: "account not open" });
        if (c.require_kyc && !(x && (x.kyc || {}).status === "approved")) return skipped.push({ id, why: "KYC not approved yet" });
        Object.assign(o, { status: "sending", approvals: [{ by: u.id, at: nowIso(), role: u.role }] }); store.put("mt5_ops", o); out.push(opRequest(o));
      });
      if (out.length) logSecurity(u, "bonus_claims_approved", null, { detail: `${out.length} joining bonus${out.length > 1 ? "es" : ""} approved (${out.map(o => o.login).join(", ").slice(0, 200)})` });
      return { ops: out, skipped };
    }
    function rejectBonusClaim(u, id, why) {
      need(u, canApproveBonus); const o = store.get("mt5_ops", id); if (!o || !o.campaign_id || o.status !== "eligible") throw new CrmError("This claim isn't waiting for approval.");
      const reason = clean(why, 300); if (!reason) throw new CrmError("Say why.", 422, { reason: "Required" });
      Object.assign(o, { status: "rejected", rejected_by: u.id, rejected_at: nowIso(), reject_reason: reason, finished_at: nowIso() }); store.put("mt5_ops", o);
      const x = store.get("clients", o.client_id); if (x) portalLog(x, `Joining bonus on ${o.login} not approved: ${reason}`, { by: u });
      return pubMoneyOp(o);
    }
    /* ---------- Sales demo accounts: created in MT5 from the lead page, freed after 7 days without use ----------
       Logins come from the sales demo series (MT5_DEMO_LOGIN_FROM–TO, default 51110001–51111000). Each login is a pool line in
       mt5_unlinked (id "DM<login>", pool "demo"): given → (no MT5 login and no trade for N days) → freed: wiped (positions,
       orders, deals deleted, balance 0), locked with unknown passwords, renamed "Free demo" → given to the next person, same
       login, with new passwords and the practice money they choose. The password is shown once to the person who created it. */
    const demoDays = () => Math.max(1, Number(mt5Cfg().demo_inactive_days) || 7);
    const DEMO_FROM = () => Number(process.env.MT5_DEMO_LOGIN_FROM) || 51110001, DEMO_TO = () => Number(process.env.MT5_DEMO_LOGIN_TO) || 51111000;
    const demoPool = () => store.all("mt5_unlinked").filter(z => z.pool === "demo");
    const demoGroups = () => [...new Set([mt5Cfg().demo_group].concat(portalCfg().account_types.map(t => t.mt5_demo_group)).filter(Boolean))];
    function salesDemoPrepare(u, leadId, d = {}) {
      const l = leadFor(u, leadId, true); need(u, isSales, "Only sales can give demo accounts.");
      if (mt5Mode() !== "api") throw new CrmError("MT5 isn't connected. Create the demo in MT5 Manager and record it.");
      if (l.dnc) throw new CrmError("This lead is on the do-not-contact list.");
      const groups = demoGroups(), group = clean(d.group, 64) || groups[0];
      if (!group) throw new CrmError("No MT5 demo group is set. An admin sets it in Client area settings → MT5 → Demo accounts.");
      if (!groups.includes(group)) throw new CrmError("Choose one of the demo groups set in Client area settings.");
      const name = clean(d.name, 100) || (l.first_name + " " + l.last_name).trim(); if (name.length < 2) throw new CrmError("Enter the account name.", 422, { name: "Required" });
      const amount = money2(d.amount); if (!(amount >= 1) || amount > 1000000) throw new CrmError("Enter the practice money (between $1 and $1,000,000).", 422, { amount: "Invalid" });
      const leverage = Number(d.leverage) || 500; if (![50, 100, 200, 300, 400, 500, 1000].includes(leverage)) throw new CrmError("Choose a leverage.", 422, { leverage: "Invalid" });
      const mine = demoPool().find(z => z.lead_id === l.id && ["given", "creating"].includes(z.status));
      if (mine && !d.confirm_second) throw new CrmError(`${l.first_name} already has demo ${mine.login}${mine.status === "creating" ? " (being created)" : ""}. Tick “Give another one” if they really need a second.`, 409);
      if (store.all("mt5_ops").some(o => o.kind === "sales_demo" && o.lead_id === l.id && o.status === "sending" && nowMs() - Date.parse(o.created_at) < 120000)) throw new CrmError("A demo for this lead is being created right now.");
      // a freed login first (oldest freed), otherwise a new one from the series
      const free = demoPool().filter(z => z.status === "free").sort((a, b) => String(a.freed_at).localeCompare(String(b.freed_at)))[0];
      const now = nowIso(), id = newId("MO");
      let login;
      if (free) { login = free.login; Object.assign(free, { status: "creating", lead_id: l.id, op_id: id }); store.put("mt5_unlinked", free); }
      else { login = nextDemoLogin(); if (!login) throw new CrmError(`All demo logins ${DEMO_FROM()}–${DEMO_TO()} are in use. Free some under MT5 → Sales demos.`);
        store.put("mt5_unlinked", Object.assign(store.get("mt5_unlinked", "DM" + login) || { id: "DM" + login, pool: "demo", login, first_seen_at: now }, { status: "creating", lead_id: l.id, op_id: id })); }
      const op = { id, kind: "sales_demo", lead_id: l.id, login, reuse: !!free, group, name, email: l.email || "", phone: ((l.dial_code || "") + (l.phone || "")).slice(0, 32), country: l.country || "", leverage, amount,
        comment: "ABSEL DEMO " + l.reference, status: "sending", attempt: 1, by: u.id, created_at: now, finished_at: null };
      store.put("mt5_ops", op);
      return Object.assign({}, op);
    }
    // MT5 said the client demo login already exists: mark it taken and give the request the next one
    function mt5DemoLoginTaken(opId, login, why) {
      const op = store.get("mt5_ops", opId); if (!op) return null;
      const z = store.get("mt5_unlinked", "DM" + login); if (z) { Object.assign(z, { status: "taken", taken_reason: clean(why, 200), account_id: null }); store.put("mt5_unlinked", z); }
      const next = nextDemoLogin(); if (!next) return null;
      store.put("mt5_unlinked", Object.assign(store.get("mt5_unlinked", "DM" + next) || { id: "DM" + next, pool: "demo", login: next, first_seen_at: nowIso() }, { status: "client", account_id: op.account_id, op_id: op.id }));
      op.demo_login = next; op.request = Object.assign({}, op.request, { demo_login: next }); store.put("mt5_ops", op); return next;
    }
    function nextDemoLogin(skip = []) {
      const un = demoPool().filter(z => z.status === "unused" && !skip.includes(z.login)).sort((a, b) => Number(a.login) - Number(b.login))[0]; if (un) return un.login;
      const used = new Set(demoPool().map(z => Number(z.login)).concat(skip.map(Number)));
      for (let n = DEMO_FROM(); n <= DEMO_TO(); n++) if (!used.has(n)) return String(n);
      return null;
    }
    // MT5 said the login already exists (not ours): mark it taken and try the next one
    function salesDemoSkip(opId, login, why) {
      const op = store.get("mt5_ops", opId); if (!op) return null;
      const z = store.get("mt5_unlinked", "DM" + login); if (z) Object.assign(z, { status: "taken", taken_reason: clean(why, 200), lead_id: null, op_id: null }), store.put("mt5_unlinked", z);
      const next = nextDemoLogin(); if (!next) return null;
      store.put("mt5_unlinked", Object.assign(store.get("mt5_unlinked", "DM" + next) || { id: "DM" + next, pool: "demo", login: next, first_seen_at: nowIso() }, { status: "creating", lead_id: op.lead_id, op_id: op.id }));
      op.login = next; op.attempt = (op.attempt || 1) + 1; store.put("mt5_ops", op); return next;
    }
    function salesDemoDone(opId, res) {
      const op = store.get("mt5_ops", opId); if (!op) throw new CrmError("Operation not found.", 404);
      const z = store.get("mt5_unlinked", "DM" + op.login), l = store.get("leads", op.lead_id), u = store.get("users", op.by) || SYSTEM, at = nowIso();
      if (!res.ok) {
        Object.assign(op, { status: "failed", error: clean(res.error, 500), finished_at: at }); store.put("mt5_ops", op);
        // reused or already created in MT5 → back to free (it is wiped before the next use); never created (including "no rights
        // for the series") → unused, tried again next time; answer lost → "check". A login that exists in MT5 but isn't ours → taken (salesDemoSkip)
        if (z && z.status === "creating") { Object.assign(z, op.reuse || res.created ? { status: "free", freed_at: z.freed_at || at } : res.unknown ? { status: "check" } : { status: "unused" }, { lead_id: null, op_id: null }); store.put("mt5_unlinked", z); }
        return { ok: false, error: op.error };
      }
      Object.assign(op, { status: "done", finished_at: at, ticket: res.ticket || null, pw_verified: res.pw_verified }); store.put("mt5_ops", op);
      Object.assign(z, { status: "given", lead_id: op.lead_id, given_at: at, given_by: op.by, name: op.name, amount: op.amount, group: op.group, leverage: op.leverage, op_id: null, uses: (z.uses || 0) + 1, last_access: null, last_trade_at: null, checked_at: at });
      store.put("mt5_unlinked", z);
      if (l) { l.demo = { login: op.login, server: mt5Cfg().demo_server || "AbselMarkets-Demo", platform: "MT5", given_at: at, given_by: op.by, sales_demo: true, amount: op.amount, leverage: op.leverage, name: op.name };
        l.reached = l.reached || {}; l.reached.demo = l.reached.demo || at;
        activity(l, u, "demo", { action: "give", label: `Demo account created in MT5: ${op.login} with $${op.amount.toLocaleString("en-US")} practice money${op.reuse ? " (reused login, reset first)" : ""}`, login: op.login });
        saveLead(l); fire("demo_given", l); }
      logSecurity(u, "sales_demo_created", null, { username: String(op.login), detail: `Demo ${op.login} for ${l ? l.reference : op.lead_id}: $${op.amount}, 1:${op.leverage}, ${op.group}` });
      return { ok: true, login: op.login, server: l ? l.demo.server : "", lead: l ? clone(l) : null };
    }
    // the sweep: demos given more than N days ago, not checked in the last 6 hours
    function demoToCheck() {
      const days = demoDays(), now = nowMs();
      return demoPool().filter(z => (z.status === "given" || (z.status === "client" && z.created && z.given_at)) && now - Date.parse(z.given_at) >= days * 864e5 && (!z.checked_at || now - Date.parse(z.checked_at) >= 6 * 3600e3)).slice(0, 50).map(z => ({ login: z.login, since: new Date(now - days * 864e5).toISOString() }));
    }
    // activity read from MT5: still used → keep; no MT5 login and no trade for N days → "freeing" (the server wipes it)
    function demoActivityResult(login, act) {
      const z = store.get("mt5_unlinked", "DM" + login); if (!z || !(z.status === "given" || (z.status === "client" && z.created))) return { free: false };
      const days = demoDays(), cut = nowMs() - days * 864e5, at = nowIso();
      const lastUse = [act.last_access, act.last_trade_at].filter(Boolean).map(Date.parse).filter(n => !isNaN(n)).sort((a, b) => b - a)[0] || 0;
      Object.assign(z, { checked_at: at, last_access: act.last_access || z.last_access || null, last_trade_at: act.last_trade_at || z.last_trade_at || null });
      const l = z.lead_id && store.get("leads", z.lead_id);
      if (l && l.demo && l.demo.login === login && act.trades > 0 && !l.demo.first_trade_at) { l.demo.first_trade_at = act.last_trade_at || at; activity(l, SYSTEM, "demo", { action: "traded", label: "First demo trade (seen in MT5)", login }); saveLead(l); }
      if (Date.parse(z.given_at) <= cut && lastUse <= cut && !(act.trades > 0)) { z.status = "freeing"; z.freeing_reason = `No MT5 login or trade for ${days} days`; store.put("mt5_unlinked", z); return { free: true }; }
      store.put("mt5_unlinked", z); return { free: false };
    }
    function demoFreeNow(u, login) {
      need(u, x => isOps(x) || isMgr(x), "Only managers or operations can free a demo."); const z = store.get("mt5_unlinked", "DM" + String(login));
      if (!z || z.pool !== "demo" || !(["given", "check"].includes(z.status) || (z.status === "client" && z.created))) throw new CrmError("Only a demo that is in use can be freed.");
      Object.assign(z, { status: "freeing", freeing_reason: "Freed by " + u.name }); store.put("mt5_unlinked", z); return { login: z.login };
    }
    function demoFreed(login, res) {
      const z = store.get("mt5_unlinked", "DM" + login); if (!z) return null; const at = nowIso();
      if (!res.ok) { Object.assign(z, { status: z.account_id ? "client" : z.lead_id ? "given" : "check", free_error: clean(res.error, 300), checked_at: at }); store.put("mt5_unlinked", z); mt5Alert(`Demo ${login} couldn't be reset: ${res.error}`); return z; }
      // a client's demo: release it from the client area and tell the client
      const ca = z.account_id && store.get("accounts", z.account_id);
      if (ca && ca.login === String(login) && ca.status === "open") {
        Object.assign(ca, { status: "released", released_login: ca.login, login: "", pw_once: null, released_at: at, released_by: "system", released_reason: z.freeing_reason || "Not used" }); store.put("accounts", ca);
        const cx = store.get("clients", ca.client_id);
        if (cx) { portalLog(cx, `Demo account ${login} released: ${z.freeing_reason || "not used"}`, { by: SYSTEM }); clientMail(cx, "tpl_portal_demo_released", { login: String(login), days: String(demoDays()) }); }
        const cl = ca.lead_id && store.get("leads", ca.lead_id); if (cl) { activity(cl, SYSTEM, "demo", { action: "expired", label: `Client demo ${login} released: ${z.freeing_reason || "not used"}. History deleted; the login goes back to the demo series`, login: String(login) }); saveLead(cl); }
      }
      const l = z.lead_id && store.get("leads", z.lead_id);
      if (l && l.demo && l.demo.login === login && !l.demo.expired_at) { l.demo.expired_at = at; activity(l, SYSTEM, "demo", { action: "expired", label: `Demo ${login} freed: ${z.freeing_reason || "not used"}. History deleted; the login goes to the next person`, login }); saveLead(l); }
      z.history = arr(z.history).concat([{ lead_id: z.lead_id, given_at: z.given_at, freed_at: at, reason: z.freeing_reason, wiped: res.wiped || null }]).slice(-20);
      Object.assign(z, { status: "free", freed_at: at, lead_id: null, given_at: null, given_by: null, name: "Free demo", free_error: null, account_id: null, client_id: null, created: false, op_id: null }); store.put("mt5_unlinked", z);
      return z;
    }
    function listSalesDemos(u) {
      need(u, x => isOps(x) || isMgr(x) || isSales(x));
      const rows = demoPool().filter(z => isMgr(u) || isOps(u) || (z.lead_id && canSee(u, store.get("leads", z.lead_id) || {})) || z.status === "free").sort((a, b) => Number(a.login) - Number(b.login)).map(z => {
        const l = z.lead_id && store.get("leads", z.lead_id); return Object.assign({}, z, { lead: l ? brief(l) : null, given_by_name: z.given_by ? userName(z.given_by) : "" }); });
      return { from: DEMO_FROM(), to: DEMO_TO(), days: demoDays(), groups: demoGroups(), server: mt5Cfg().demo_server || "AbselMarkets-Demo", rows,
        counts: { given: rows.filter(z => z.status === "given").length, free: rows.filter(z => z.status === "free").length, total: DEMO_TO() - DEMO_FROM() + 1, used: rows.filter(z => z.status !== "taken").length } };
    }
    function listMoneyOps(u, f = {}) {
      need(u, x => isOps(x) || isMgr(x));
      let rows = store.all("mt5_ops").filter(o => o.kind === "money" && (!o.campaign_id || o.status !== "eligible")); if (f.account_id) rows = rows.filter(o => o.account_id === f.account_id); if (f.status) rows = rows.filter(o => o.status === f.status);
      return { enabled: mt5Money(), second_over: moneyLimit(), rows: rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 300).map(pubMoneyOp) };
    }
    // MT5's answer for a money operation
    function moneyDone(op, res, by) {
      const a = store.get("accounts", op.account_id), x = a && store.get("clients", a.client_id), label = MONEY_LABEL[op.type + "_" + op.direction], l = x && leadOfClient(x);
      const p = op.payment_id && store.get("payments", op.payment_id);
      if (op.status === "done") { op.ticket = res.ticket ? String(res.ticket) : op.ticket || null; store.put("mt5_ops", op); }
      logSecurity(by, op.status === "done" ? "mt5_money_posted" : "mt5_money_failed", null, { username: String(op.login), detail: `${label} $${op.amount} on ${op.login} (${op.comment})${op.ticket ? " deal #" + op.ticket : ""}${op.error ? ": " + op.error : ""}` });
      if (p) return moneyForPayment(op, p, by);
      if (op.status !== "done") {
        if (x) portalLog(x, `${label} of $${op.amount} on ${op.login} ${op.status === "unknown" ? "not confirmed by MT5" : "failed"}: ${op.error}`, { by });
        opsUsers().forEach(z => notify(z.id, `⚠️ MT5 ${label.toLowerCase()} $${op.amount} on ${op.login} ${op.status === "unknown" ? "not confirmed — use Check MT5 again" : "failed: " + op.error}`, a && a.lead_id, "ops"));
        return { ok: false, error: op.error, money: pubMoneyOp(op) };
      }
      if (op.campaign_id) { const c = campaignsAll().find(z => z.id === op.campaign_id); if (l) activity(l, by, "bonus", { action: "joining_bonus", amount: op.amount, label: `${c ? CAMP_KIND[campKind(c)] : "Bonus"} $${op.amount} credit on ${op.login} (${c ? c.name : "campaign"}, MT5 deal #${op.ticket || "?"})` }); }
      if (x) portalLog(x, `${label} of $${op.amount} on ${op.login} posted in MT5 (deal #${op.ticket || "?"}, “${op.comment}”). Reason: ${op.reason}`, { by });
      if (l) activity(l, by, "portal", { label: `${label}: $${op.amount} on ${op.login} (MT5 deal #${op.ticket || "?"})` });
      // bonuses use their editable template (Templates → Bonus: …); other money operations keep the plain notice below
      const camp = op.campaign_id && campaignsAll().find(c => c.id === op.campaign_id), dep = op.dep_payment_id && store.get("payments", op.dep_payment_id);
      if (x && op.bonus_back && !op.expiry) { clientMail(x, "tpl_bonus_back", { amount: "$" + op.amount.toLocaleString("en-US"), login: op.login, reference: (store.get("payments", op.wd_payment_id) || {}).reference || "" }); }
      else if (x && camp && op.tell_client) { clientMail(x, { joining: "tpl_bonus_joining", ftd: "tpl_bonus_ftd", redeposit: "tpl_bonus_deposit" }[campKind(camp)], { amount: "$" + op.amount.toLocaleString("en-US"), login: op.login, campaign: camp.name,
          deposit_amount: dep ? "$" + Number(dep.amount).toLocaleString("en-US") : "", percent: camp.percent != null ? String(camp.percent) : "" });
        if (l) fire({ joining: "joining_bonus_credited", ftd: "ftd_bonus_credited", redeposit: "deposit_bonus_credited" }[campKind(camp)] || "joining_bonus_credited", l, { amount: "$" + op.amount.toLocaleString("en-US"), login: op.login, deposit_amount: dep ? "$" + Number(dep.amount).toLocaleString("en-US") : "" }); } // WhatsApp service messages (Settings › WhatsApp)
      else if (l && op.tell_client) queueMessage(l, by, { id: null, channel: "email", category: "transactional", name: "MT5 account " + (op.direction === "in" ? "credited" : "debited"),
        subject: op.campaign_id ? `Your $${op.amount} ${(CAMP_KIND[campKind(campaignsAll().find(c => c.id === op.campaign_id) || {})] || "bonus").replace("FTD", "first deposit").toLowerCase()} is on account ${op.login}` : `${op.type === "credit" ? "Credit" : "Balance"} ${op.direction === "in" ? "added to" : "removed from"} your account ${op.login}`, preheader: `${label}: $${op.amount}`,
        body: `Hi {{first_name}},\n\n${op.direction === "in" ? "We added" : "We removed"} $${op.amount.toLocaleString("en-US")} ${op.type === "credit" ? "of trading credit" : "of balance"} ${op.direction === "in" ? "to" : "from"} your MT5 account ${op.login}.${op.type === "credit" ? "\n\nCredit can be used for trading but can't be withdrawn." : ""}\n\nIf you have questions, reply to this email.\n\nAbsel Global` }, { transactional: true });
      return { ok: true, money: pubMoneyOp(op) };
    }
    // Client requests: a deposit is credited in MT5 when operations completes it; a withdrawal is debited in MT5 at its final approval
    function payPosts(p) {
      if (!mt5Money() || !(["deposit", "withdrawal"].includes(p.type) || (p.type === "ib_payout" && p.method === "mt5"))) return false; // IB payouts to MT5 are credited too (Dec 23)
      const a = store.get("accounts", p.account_id); if (!a || a.kind !== "live" || !loginOk(a.login)) return false;
      if (p.mt5 && p.mt5.posted) return false; // already posted by us
      if (store.all("mt5_ops").some(o => o.kind === "money" && o.payment_id === p.id && ["done", "sending", "unknown"].includes(o.status))) return false;
      const m = payMatch(p); return !(m && m.seen); // already done by hand in MT5 Manager: the existing confirm flow handles it
    }
    function payPostOp(u, p, amount, extra) {
      const a = store.get("accounts", p.account_id), dir = p.type === "withdrawal" ? "out" : "in", id = newId("MO");
      const op = { id, kind: "money", command: "trade/balance", account_id: a.id, login: a.login, type: "balance", direction: dir, amount, signed: dir === "out" ? -amount : amount,
        comment: (REF_PREFIX[p.type] + " " + p.reference + (p.type === "withdrawal" && MT5_TAG[methodKind(p)] ? " " + MT5_TAG[methodKind(p)] : "")).slice(0, 31), reason: p.type === "ib_payout" ? `Partner payout ${p.reference}` : `Client ${p.type} ${p.reference}${MT5_TAG[methodKind(p)] ? " (" + p.method_name + ")" : ""}`, tell_client: false, payment_id: p.id, pay: extra || null,
        approvals: arr(p.approvals).length ? arr(p.approvals) : [{ by: u.id, at: nowIso(), role: u.role }], status: "sending", attempt: 1, by: u.id,
        request: { login: a.login, type: "balance", amount: dir === "out" ? -amount : amount }, created_at: nowIso(), finished_at: null };
      if (op.comment.length > 31) throw new CrmError("The reference is too long for an MT5 comment. Do this one in MT5 Manager.");
      if (!op.comment.includes(REF_PREFIX[p.type] + " " + p.reference)) throw new CrmError("The reference is too long for an MT5 comment. Do this one in MT5 Manager.");
      store.put("mt5_ops", op); p.posting = op.id; delete p.mt5_post_error; store.put("payments", p);
      return op;
    }
    function moneyForPayment(op, p, by) {
      const x = store.get("clients", p.client_id), what = p.type === "withdrawal" ? "debit" : "credit";
      if (op.status === "unknown") { store.put("payments", p); // stays locked until Check MT5 again finds or rules out the deal
        opsUsers().forEach(z => notify(z.id, `⚠️ MT5 didn't confirm the ${what} for ${p.reference}. Use Check MT5 again in MT5 money before anything else.`, p.lead_id, "ops"));
        return { ok: false, unknown: true, error: op.error, payment: pubPayment(p) }; }
      delete p.posting;
      if (op.status !== "done") { p.mt5_post_error = op.error; store.put("payments", p);
        if (x) portalLog(x, `MT5 ${what} for ${p.type} ${p.reference} failed: ${op.error}`, { by });
        opsUsers().forEach(z => notify(z.id, `⚠️ MT5 ${what} for ${p.reference} ($${op.amount}) failed: ${op.error}`, p.lead_id, "ops"));
        return { ok: false, error: op.error, payment: pubPayment(p) }; }
      const rec = { matched: true, posted: true, op_id: op.id, tickets: [op.ticket], legs: [{ leg: p.type, ticket: op.ticket, login: op.login, amount: op.signed }], by: op.by, at: nowIso() };
      if (p.type === "withdrawal") { p.mt5 = rec; p.mt5_debited = { ticket: op.ticket, at: nowIso() }; store.put("payments", p);
        try { bonusBackFor(p); } catch (e) { console.error("Bonus take-back:", e.message); }
        if (x) portalLog(x, `Withdrawal ${p.reference}: $${op.amount} debited in MT5 (deal #${op.ticket}). Waiting for the payout`, { by });
        opsUsers().forEach(z => notify(z.id, `💸 ${p.reference} debited in MT5 (deal #${op.ticket}). Pay the client, then Complete with the payout reference`, p.lead_id, "ops"));
        return { ok: true, payment: pubPayment(p) }; }
      p.mt5 = rec; const pay = op.pay || {}, ref = ["MT5 deal #" + op.ticket, pay.reference].filter(Boolean).join(" · ");
      const l = leadOfClient(x); if (l) activity(l, by, "portal", { label: `${p.type === "ib_payout" ? "Partner payout" : "Deposit"} ${p.reference} credited in MT5 (deal #${op.ticket})` });
      return { ok: true, payment: completePayment(by, p, op.amount, ref, pay.note || "") };
    }
    function listMt5Ops(u, f = {}) {
      need(u, x => isOps(x) || isMgr(x));
      let rows = store.all("mt5_ops"); if (f.account_id) rows = rows.filter(o => o.account_id === f.account_id); if (f.kind) rows = rows.filter(o => o.kind === f.kind); if (f.status) rows = rows.filter(o => o.status === f.status);
      return rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 300).map(o => Object.assign({}, o, { by_name: o.by === SYSTEM.id ? "System" : userName(o.by) }));
    }

    /* ---------- matching: MT5 balance deals made in MT5 Manager ↔ our requests ---------- */
    const REF_PREFIX = { deposit: "DEP", withdrawal: "WD", transfer_out: "TRF-OUT", transfer_in: "TRF-IN", ib_payout: "IB", bonus: "BONUS" };
    const matchHours = () => Math.max(0.25, Number(mt5Cfg().match_after_hours) || 2);
    const usd = v => (v < 0 ? "−$" : "$") + Math.abs(money2(v)).toLocaleString("en-US");
    // Balance deals by the references in their comments ("DEP D-H920NU" → key "DEP D-H920NU"). Comments are typed by people,
    // so the prefix can sit anywhere in the comment and be followed by a space, # or colon.
    function balanceDealIndex() {
      const idx = new Map();
      store.all("mt5_deals").forEach(d => {
        if (d.action !== 2 || !d.comment) return;
        const re = /(?:^|[^A-Za-z0-9])(TRF-OUT|TRF-IN|DEP|WD|IB|BONUS)[\s#:]+([A-Za-z0-9][A-Za-z0-9_-]{2,})/gi; let m;
        while ((m = re.exec(d.comment))) { const k = m[1].toUpperCase() + " " + m[2].toUpperCase(); if (!idx.has(k)) idx.set(k, []); if (!idx.get(k).includes(d)) idx.get(k).push(d); }
      });
      return idx;
    }
    // One expected balance deal. state: match | amount | login | duplicate | missing | late
    function matchLeg(idx, ref, l, since) {
      const comment = REF_PREFIX[l.leg] + " " + ref, deals = idx.get(comment.toUpperCase()) || [];
      const out = { leg: l.leg, comment, login: l.login || "", amount: money2(l.amount), deals: deals.map(d => ({ ticket: d.ticket, login: d.login, amount: d.profit, time: d.time, comment: d.comment })), state: "missing", warn: "", ticket: null };
      if (!deals.length) { const h = since ? (nowMs() - Date.parse(since)) / 36e5 : 0; if (since && h >= matchHours()) { out.state = "late"; out.warn = `No MT5 deal with “${comment}” after ${Math.floor(h)} h`; } return out; }
      if (deals.length > 1) { out.state = "duplicate"; out.warn = `${deals.length} MT5 deals have “${comment}” (#${deals.map(d => d.ticket).join(", #")}). Check MT5 Manager: one may be a mistake`; return out; }
      const d = deals[0]; out.ticket = d.ticket;
      if (l.login && d.login !== l.login) { out.state = "login"; out.warn = `MT5 deal #${d.ticket} is on ${d.login}, not on ${l.login}`; }
      else if (money2(d.profit) !== money2(l.amount)) { out.state = "amount"; out.warn = `MT5 deal #${d.ticket} is ${usd(d.profit)}, the request is ${usd(l.amount)}`; }
      else out.state = "match";
      return out;
    }
    // What MT5 should show for a request: deposit +, withdrawal −, transfer − then +, partner payout to MT5 +
    function payLegs(p) {
      const lo = id => (store.get("accounts", id) || {}).login || "", got = p.gateway && Number(p.gateway.paid) > 0 ? money2(p.gateway.paid) : p.amount;
      if (p.type === "deposit") return [{ leg: "deposit", login: lo(p.account_id), amount: got }];
      if (p.type === "withdrawal") return [{ leg: "withdrawal", login: lo(p.account_id), amount: -p.amount }];
      if (p.type === "transfer") return [{ leg: "transfer_out", login: lo(p.account_id), amount: -p.amount }, { leg: "transfer_in", login: lo(p.to_account_id), amount: p.amount }];
      if (p.type === "ib_payout" && p.method === "mt5") return [{ leg: "ib_payout", login: lo(p.account_id), amount: p.amount }];
      return [];
    }
    // api mode only. ok = every leg is seen exactly once, on the right login, for the right amount: "Seen in MT5", one-click confirm.
    function payMatch(p, idx) {
      if (mt5Mode() !== "api") return null;
      const legs = payLegs(p); if (!legs.length) return null;
      idx = idx || balanceDealIndex();
      const lastApproval = arr(p.approvals).map(z => z.at).sort().pop() || null, open = OPEN_PAY.includes(p.status);
      // the clock for "nothing in MT5 after X hours" starts when operations can act: deposits once the money is there, withdrawals and payouts once approved
      const since = !open ? null : ["withdrawal", "ib_payout"].includes(p.type) ? (p.status === "approved" ? lastApproval : null) : p.gateway && !(Number(p.gateway.paid) > 0) ? null : p.created_at;
      const out = legs.map(l => matchLeg(idx, p.reference, l, since)), seen = out.filter(x => x.deals.length).length;
      const warn = out.map(x => x.warn).filter(Boolean);
      if (open && seen && ["withdrawal", "ib_payout"].includes(p.type) && p.status !== "approved") warn.unshift(`Already ${p.type === "withdrawal" ? "debited" : "credited"} in MT5 before the approval was complete`);
      const ok = out.every(x => x.state === "match");
      return { legs: out, ok, seen, tickets: ok ? out.map(x => x.ticket) : [], warn, late: out.some(x => x.state === "late") };
    }
    // Withdrawals and transfers already debited in MT5 no longer hold the client's balance: the synced balance shows the debit
    const debitSeen = (p, idx) => { const m = payMatch(p, idx); return !!(m && m.legs[0] && m.legs[0].amount < 0 && m.legs[0].deals.some(d => d.login === m.legs[0].login && d.amount < 0)); };
    // Done by hand in MT5 Manager: operations gives the MT5 deal number; it must be a balance deal on this account, the right
    // direction and amount, and not linked to another request already. Returns the record kept on the request.
    function manualDeal(u, p, ticket, amount) {
      const t = digits(ticket); if (!t) throw new CrmError("Enter the MT5 deal number (ticket) from MT5 Manager.", 422, { mt5_deal: "Required" });
      const a = store.get("accounts", p.account_id) || {}, out = p.type !== "deposit", deal = store.all("mt5_deals").find(z => String(z.ticket) === t);
      if (!deal) throw new CrmError(`MT5 deal #${t} hasn't been read from MT5 yet. New deals come in every 2 minutes: check the number, or try again shortly.`, 422, { mt5_deal: "Not found yet" });
      if (Number(deal.action) !== 2) throw new CrmError(`MT5 deal #${t} is a trade, not a balance ${out ? "withdrawal" : "deposit"}.`, 422, { mt5_deal: "Not a balance deal" });
      if (String(deal.login) !== String(a.login)) throw new CrmError(`MT5 deal #${t} is on MT5 account ${deal.login}, not on ${a.login}.`, 422, { mt5_deal: "Other account" });
      if (out ? !(Number(deal.profit) < 0) : !(Number(deal.profit) > 0)) throw new CrmError(`MT5 deal #${t} is a ${Number(deal.profit) < 0 ? "debit" : "credit"}; this ${p.type} needs a ${out ? "debit" : "credit"}.`, 422, { mt5_deal: "Wrong direction" });
      if (Math.abs(Math.abs(Number(deal.profit)) - Number(amount)) > 0.009) throw new CrmError(`MT5 deal #${t} is $${money2(Math.abs(deal.profit))} in MT5, but this ${p.type} is $${money2(amount)}. Check the amount.`, 422, { mt5_deal: "Amount differs" });
      const used = store.all("payments").find(z => z.id !== p.id && z.mt5 && arr(z.mt5.tickets).map(String).includes(t));
      if (used) throw new CrmError(`MT5 deal #${t} is already linked to ${used.reference}.`, 422, { mt5_deal: "Already used" });
      return { matched: true, by_hand: true, tickets: [t], legs: [{ leg: p.type, ticket: t, login: deal.login, amount: Number(deal.profit) }], comment: deal.comment || "", by: u.id, at: nowIso() };
    }
    // Confirming a request in api mode: the matched deal(s), or the reason there is none (logged). Manual mode and bank/USDT payouts: null.
    function mt5Confirm(u, p, d) {
      const m = payMatch(p); if (!m) return null;
      const comments = m.legs.map(x => "“" + x.comment + "”").join(" and ");
      if (d.mt5_ticket) {
        if (!m.ok) throw new CrmError("The MT5 deal no longer matches this request. Check the warnings, or confirm without a match and give the reason.");
        const want = String(d.mt5_ticket).split(/[\s,/#]+/).filter(Boolean).sort().join(), have = m.tickets.slice().sort().join();
        if (want !== have) throw new CrmError("That isn't the MT5 deal matched to this request. Reload and try again.");
        return { matched: true, tickets: m.tickets, amount: Math.abs(m.legs[0].amount), record: { matched: true, tickets: m.tickets, legs: m.legs.map(x => ({ leg: x.leg, ticket: x.ticket, login: x.login, amount: x.amount })), by: u.id, at: nowIso() } };
      }
      const why = clean(d.no_match_reason, 300);
      if (!why) throw new CrmError(m.seen ? `The MT5 deal doesn't match this request exactly (${m.warn.join("; ")}). Say why you confirm it anyway.` : `No MT5 deal with ${comments} was found. Say why you confirm without it (e.g. the MT5 comment is missing).`, 422, { no_match_reason: "Required" });
      return { matched: false, reason: why, record: { matched: false, reason: why, warn: m.warn.slice(0, 5), deals: m.legs.flatMap(x => x.deals.map(z => z.ticket)), by: u.id, at: nowIso() } };
    }
    // Balance deals with one of our prefixes but a reference we don't know (a typo in MT5 Manager, or an operation outside the system)
    function mt5UnknownRefs(days = 30) {
      const since = new Date(nowMs() - days * 864e5).toISOString(), refs = new Set(store.all("payments").map(p => String(p.reference || "").toUpperCase()).concat(store.all("bonuses").map(b => String(b.id).toUpperCase())));
      const out = [];
      balanceDealIndex().forEach((deals, key) => { const ref = key.slice(key.indexOf(" ") + 1); if (refs.has(ref)) return; deals.filter(d => d.time >= since).forEach(d => out.push({ ticket: d.ticket, login: d.login, amount: d.profit, time: d.time, comment: d.comment, ref: key })); });
      return out.sort((a, b) => String(b.time).localeCompare(String(a.time))).slice(0, 200);
    }
    // During the sync: tell operations what just appeared in MT5 (nothing is confirmed here)
    function mt5NoticeBalance(deals) {
      const idx = balanceDealIndex(), keys = new Set(), out = { seen: 0, unknown: 0 };
      deals.forEach(d => { const re = /(?:^|[^A-Za-z0-9])(TRF-OUT|TRF-IN|DEP|WD|IB|BONUS)[\s#:]+([A-Za-z0-9][A-Za-z0-9_-]{2,})/gi; let m; while ((m = re.exec(d.comment || ""))) keys.add(m[1].toUpperCase() + " " + m[2].toUpperCase()); });
      keys.forEach(key => {
        const ref = key.slice(key.indexOf(" ") + 1), p = store.all("payments").find(z => String(z.reference || "").toUpperCase() === ref), b = !p && store.all("bonuses").find(z => String(z.id).toUpperCase() === ref);
        if (p) { if (!OPEN_PAY.includes(p.status)) return; const m = payMatch(p, idx); out.seen++; const x = store.get("clients", p.client_id);
          opsUsers().forEach(z => notify(z.id, `${m && m.ok ? "👀 Seen in MT5" : "⚠️ Check in MT5"}: ${key} · ${x ? x.first_name + " " + x.last_name : ""}${m && !m.ok && m.warn.length ? " · " + m.warn[0] : ". Confirm it in Client money"}`, p.lead_id, "ops")); return; }
        if (b) { if (b.status !== "requested") return; out.seen++; store.all("users").filter(z => z.active !== false && (z.role === "manager" || z.role === "admin")).forEach(z => notify(z.id, `👀 Seen in MT5: ${key}. Confirm the $${b.amount} account`, b.lead_id, "bonus")); return; }
        out.unknown++; opsUsers().forEach(z => notify(z.id, `⚠️ MT5 balance deal with “${key}”, a reference we don't know. Check it in MT5 reconciliation`, null, "ops"));
      });
      return out;
    }
    // The $100 account: Absel Markets credits it in MT5 Manager with BONUS <id>
    function bonusMatch(b, idx) {
      if (mt5Mode() !== "api") return null;
      const m = matchLeg(idx || balanceDealIndex(), b.id, { leg: "bonus", login: digits(b.account_id), amount: b.amount }, b.status === "requested" ? b.created_at : null);
      return { legs: [m], ok: m.state === "match", seen: m.deals.length ? 1 : 0, tickets: m.state === "match" ? [m.ticket] : [], warn: m.warn ? [m.warn] : [], comment: m.comment };
    }

    /* =====================================================================
       IB / PARTNER PROGRAMME. An approved client becomes a partner with a code and links. Clients who register with the
       code are attributed for good (only partnerships can move them). Commission comes from real MT5 deals synced into
       mt5_deals: per lot for the client's IB (level 1) and an override for the IB's master (level 2), plus an optional CPA.
       Lines are never deleted: they are held, released, reversed or adjusted with a reason. Payouts are payments of type
       ib_payout with the same approval rules as withdrawals. Partners only ever see their clients masked.
       ===================================================================== */
    const isPartnerships = u => isAdmin(u) || u.role === "partnerships";
    // approve / reject applications and set a partner's plan, master, recruiting and rebates: partnerships team or operations (1 Jan 2027). Commission money stays partnerships.
    const mayPartners = u => isPartnerships(u) || isOps(u);
    const ibCfg = () => { const d = clone(DEFAULT_SETTINGS.ib), s = settings().ib || {}; return Object.assign(d, s, { symbol_groups: arr(s.symbol_groups).length ? s.symbol_groups : d.symbol_groups }); };
    const IB_DOC_KINDS = [{ id: "ib_company_reg", label: "Company registration certificate" }, { id: "ib_company_directors", label: "Register of directors and shareholders" }, { id: "ib_company_address", label: "Company proof of address" }];
    const SYMBOL_GROUPS = ["forex", "metals", "indices", "energy", "crypto", "other"];
    const IB_HOLD = { short: m => `Trade closed in under ${m}`, own: () => "Own trading (not paid)", fingerprint: () => "Under review: the client shares details with the partner", holdback: d => `CPA on hold until ${d} (holdback period)`, withdrawal: () => "CPA on hold: the client withdrew after the first deposit", manual: r => r || "On hold by the partnerships team" };
    const partnerOfClient = cid => store.all("partners").find(p => p.client_id === cid) || null;
    const ibByCode = code => { const c = clean(code, 12).toUpperCase(); return c ? store.all("partners").find(p => p.code === c) || null : null; };
    const maskName = x => x ? (clean(x.first_name, 40) + (x.last_name ? " " + clean(x.last_name, 40).charAt(0).toUpperCase() + "." : "")).trim() : "Client";
    const symbolGroup = sym => { for (const g of arr(ibCfg().symbol_groups)) { try { if (new RegExp(g.pattern).test(String(sym || ""))) return SYMBOL_GROUPS.includes(g.group) ? g.group : "other"; } catch (e) {} } return "other"; };
    const periodOf = iso => localDay(iso).slice(0, 7);
    const thisPeriod = () => periodOf(nowIso());
    function ibAudit(pt, u, action, before, after, note) { pt.audit = arr(pt.audit).concat([{ at: nowIso(), by: u ? u.id : "system", action, before: before === undefined ? null : before, after: after === undefined ? null : after, note: clean(note, 300) }]).slice(-500); }
    function genIbCode() { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let c; do { c = ""; for (let i = 0; i < 7; i++) c += a[Math.floor(Math.random() * a.length)]; } while (store.all("partners").some(p => p.code === c)); return c; }
    const partnerUsers = () => store.all("users").filter(x => x.active !== false && (x.role === "admin" || x.role === "partnerships"));
    const ibClientMail = (pt, tpl, vars) => { const x = store.get("clients", pt.client_id); if (x) clientMail(x, tpl, Object.assign({ code: pt.code || "" }, vars || {})); };

    /* ---------- MT5 groups (Settings → MT5 groups) and plans built on them (Dec 23) ----------
       Only groups that start with "Global\" are ours. The number in the name is the most we pay per lot on that group in total
       (IB + master override): Global\ECN_16_USD → $16. A plan may list groups (account type → group, $ per lot per symbol group,
       master override); then IB clients get only those account types, their accounts open in the plan's group and rebate is
       worked out from the account's real MT5 group. A plan without groups works exactly as before. */
    const OUR_GROUP = /^Global\\/i;
    const capFromName = name => { const seg = String(name || "").split("\\").pop(); const tok = seg.split(/[_\-\s]+/).find(t => /^\d+(\.\d+)?$/.test(t)); return tok === undefined ? null : Number(tok); };
    const groupsAll = () => arr(settings().mt5_groups).filter(g => g && OUR_GROUP.test(g.name));
    const groupByName = name => groupsAll().find(g => g.name.toLowerCase() === String(name || "").toLowerCase()) || null;
    const groupCap = g => !g ? null : g.cap != null && g.cap !== "" ? Number(g.cap) : capFromName(g.name);
    const planGroups = plan => arr(plan && plan.groups).filter(e => e && e.group);
    const planGroupFor = (plan, name) => planGroups(plan).find(e => e.group.toLowerCase() === String(name || "").toLowerCase()) || null;
    const groupMode = plan => planGroups(plan).length > 0;
    // the IB's rate on a group: their own number if set, else the plan's; null when the group isn't in the plan
    const rateG = (pt, plan, name, sg) => { const e = planGroupFor(plan, name); if (!e) return null; const own = ((pt && pt.group_rates) || {})[e.group]; const v = own && own[sg] != null && own[sg] !== "" ? own[sg] : (e.rates || {})[sg]; return Number(v) || 0; };
    const overrideG = (plan, name, sg) => { const e = planGroupFor(plan, name); return e ? Number((e.override || {})[sg]) || 0 : 0; };
    const guessType = name => { const n = String(name).toLowerCase(), ids = portalCfg().account_types.map(t => t.id); return ["ecn", "stp", "cent", "islamic"].find(k => ids.includes(k) && (n.includes(k) || (k === "islamic" && /isl|swap/.test(n)))) || ""; };
    function listMt5Groups(u) {
      need(u, x => isOps(x) || isPartnerships(x));
      const types = portalCfg().account_types, plans = store.all("ib_plans");
      return groupsAll().map(g => { const t = types.find(z => z.id === g.type), direct = types.filter(z => (z.mt5_group || "").toLowerCase() === g.name.toLowerCase() || (z.mt5_demo_group || "").toLowerCase() === g.name.toLowerCase());
        return Object.assign({}, g, { type_name: t ? t.name : "", cap: groupCap(g), cap_from: g.cap != null && g.cap !== "" ? "set" : capFromName(g.name) != null ? "name" : null,
          direct: direct.map(z => z.name), accounts: store.all("accounts").filter(a => (a.group || "").toLowerCase() === g.name.toLowerCase() && a.status !== "rejected").length,
          plans: plans.filter(p => planGroupFor(p, g.name)).map(p => p.name).sort() }); }).sort((a, b) => a.name.localeCompare(b.name));
    }
    function saveMt5Group(u, d = {}) {
      need(u, isAdmin, "Only an admin can change MT5 groups.");
      const name = clean(d.name, 80); if (!OUR_GROUP.test(name)) throw new CrmError("Only groups that start with Global\\ can be used.", 422, { name: "Invalid" });
      const types = portalCfg().account_types, type = clean(d.type, 20); if (type && !types.some(t => t.id === type)) throw new CrmError("Choose an account type.", 422, { type: "Invalid" });
      const kind = d.kind === "demo" ? "demo" : "live", ib = !!d.ib && kind === "live";
      let cap = d.cap === "" || d.cap == null ? null : Number(d.cap); if (cap != null && !(cap >= 0 && cap <= 1000)) throw new CrmError("Enter the max rebate per lot (0 to 1000).", 422, { cap: "Invalid" });
      if (cap != null && cap === capFromName(name)) cap = null;   // same as the name: keep reading it from the name
      if (ib && cap == null && capFromName(name) == null) throw new CrmError("This group's name has no number: set its max rebate per lot before using it in IB plans.", 422, { cap: "Required" });
      if (ib && !type) throw new CrmError("Choose the account type clients see for this group.", 422, { type: "Required" });
      const list = arr(settings().mt5_groups).filter(g => g && g.name), cur = list.find(g => g.name.toLowerCase() === name.toLowerCase());
      if (!ib && cur && store.all("ib_plans").some(p => planGroupFor(p, name))) throw new CrmError("This group is in an IB plan. Take it out of the plan first.");
      const g = { name: cur ? cur.name : name, label: clean(d.label, 60) || (cur && cur.label) || name.split("\\").pop(), type, kind, ib, cap, currency: clean(d.currency, 8) || (cur && cur.currency) || "" };
      const next = cur ? list.map(z => z === cur ? g : z) : list.concat([g]);
      store.put("settings", Object.assign(settings(), { mt5_groups: next })); logSecurity(u, "mt5_group_saved", null, { detail: `${g.name}: ${g.label}, ${g.kind}, IB ${g.ib ? "yes" : "no"}, max ${groupCap(g) ?? "—"}` });
      return listMt5Groups(u).find(z => z.name === g.name);
    }
    function removeMt5Group(u, name) {
      need(u, isAdmin, "Only an admin can change MT5 groups.");
      if (store.all("ib_plans").some(p => planGroupFor(p, name))) throw new CrmError("This group is in an IB plan. Take it out of the plan first.");
      store.put("settings", Object.assign(settings(), { mt5_groups: arr(settings().mt5_groups).filter(g => g && g.name.toLowerCase() !== String(name).toLowerCase()) })); return { ok: true };
    }
    // groups read from MT5: only Global\ ones are added; existing ones keep their settings
    function importMt5Groups(u, rows) {
      need(u, x => isAdmin(x) || isOps(x), "Only an admin or operations can load groups.");
      const list = arr(settings().mt5_groups).filter(g => g && g.name); let added = 0, skipped = 0;
      arr(rows).forEach(r => { const name = clean(r && (r.group || r.name), 80); if (!OUR_GROUP.test(name)) { skipped++; return; } if (list.some(g => g.name.toLowerCase() === name.toLowerCase())) return;
        list.push({ name, label: name.split("\\").pop(), type: guessType(name), kind: /demo/i.test(name) ? "demo" : "live", ib: false, cap: null, currency: clean(r.currency, 8) || "" }); added++; });
      store.put("settings", Object.assign(settings(), { mt5_groups: list })); return { added, skipped, total: list.length };
    }
    // Every rebate this partner would get must fit: ≤ the group's max, and for a sub-IB, sub-IB rate + master's override ≤ the master's rate.
    function partnerRateProblems(pt, plan, par, parPlan) {
      if (!groupMode(plan)) return [];
      const out = [], SG = SYMBOL_GROUPS.filter(g => g !== "other").concat(["other"]);
      const sub = par && groupMode(parPlan);
      planGroups(plan).forEach(e => { const g = groupByName(e.group), cap = groupCap(g), short = e.group.split("\\").pop();
        if (sub && !planGroupFor(parPlan, e.group)) { out.push(`${short} isn't in the master's plan, so a sub-IB can't use it.`); return; }
        SG.forEach(sg => { const r = rateG(pt, plan, e.group, sg) || 0; if (!r) return;
          if (cap != null && r > cap) out.push(`${short} ${sg}: $${r} is above the group's max $${cap}.`);
          if (sub) { const mr = rateG(par, parPlan, e.group, sg) || 0, ov = overrideG(parPlan, e.group, sg); if (r + ov > mr + 1e-9) out.push(`${short} ${sg}: $${r} + master's override $${ov} = $${money2(r + ov)}, more than the master's $${mr}. Most allowed: $${money2(Math.max(0, mr - ov))}.`); } }); });
      return out;
    }
    const checkPartnerRates = (pt, planOverride) => { const plan = planOverride || store.get("ib_plans", pt.plan_id), par = pt.parent_id ? store.get("partners", pt.parent_id) : null;
      const p = partnerRateProblems(pt, plan, par, par && store.get("ib_plans", par.plan_id));
      if (p.length) throw new CrmError((pt.code ? pt.code + ": " : "") + p.slice(0, 3).join(" ") + (p.length > 3 ? ` (+${p.length - 3} more)` : ""), 422); };
    // the master's numbers changed: every sub-IB under them must still fit
    const checkSubsOf = (pt, ptPlan) => store.all("partners").filter(z => z.parent_id === pt.id && ["approved", "suspended"].includes(z.status)).forEach(z => {
      const p = partnerRateProblems(z, store.get("ib_plans", z.plan_id), pt, ptPlan || store.get("ib_plans", pt.plan_id));
      if (p.length) throw new CrmError(`Sub-IB ${z.code}: ` + p.slice(0, 2).join(" ") + " Lower the sub-IB's numbers first.", 422); });
    function savePartnerRates(u, id, rates, reason) {
      need(u, mayPartners, "Only the partnerships team or operations can change a partner's rebates.");
      const pt = store.get("partners", id); if (!pt || !["approved", "suspended"].includes(pt.status)) throw new CrmError("Partner not found.", 404);
      const plan = store.get("ib_plans", pt.plan_id); if (!groupMode(plan)) throw new CrmError("This partner's plan has no MT5 groups. Add groups to the plan first.");
      const SG = SYMBOL_GROUPS, next = {};
      Object.keys(rates || {}).forEach(gname => { const e = planGroupFor(plan, gname); if (!e) return; const row = {};
        SG.forEach(sg => { const v = (rates[gname] || {})[sg]; if (v === "" || v == null) return; const n = Number(v); if (!(n >= 0 && n <= 1000)) throw new CrmError("Rebates are $0 to $1,000 per lot.", 422); row[sg] = Math.round(n * 100) / 100; });
        if (Object.keys(row).length) next[e.group] = row; });
      const before = clone(pt.group_rates || {}), trial = Object.assign({}, pt, { group_rates: next });
      checkPartnerRates(trial, plan); checkSubsOf(trial, plan);
      pt.group_rates = next; ibAudit(pt, u, "rates_changed", before, next, clean(reason, 300) || "Partner rebates changed"); store.put("partners", pt);
      return partnerRow(pt);
    }
    // what the IB is paid, per account type (for the partner area and the back office)
    const rebateTable = (pt, plan) => planGroups(plan).map(e => { const g = groupByName(e.group), t = portalCfg().account_types.find(z => z.id === (g && g.type));
      const r = {}, o = {}; SYMBOL_GROUPS.forEach(sg => { r[sg] = rateG(pt, plan, e.group, sg) || 0; o[sg] = overrideG(plan, e.group, sg); });
      return { type: g ? g.type : "", type_name: t ? t.name : (g ? g.label : e.group), rates: r, override: o }; });
    // the plan group that a client of this IB gets for an account type (null: not offered / plan has no groups)
    function ibPlanFor(x) { if (!x || !x.partner_id) return null; const pt = store.get("partners", x.partner_id); if (!pt || pt.status !== "approved") return null; const plan = store.get("ib_plans", pt.plan_id); return groupMode(plan) ? { pt, plan } : null; }
    const ibGroupForType = (x, typeId) => { const ip = ibPlanFor(x); if (!ip) return undefined; const e = planGroups(ip.plan).find(z => { const g = groupByName(z.group); return g && g.type === typeId && g.kind === "live"; }); return e ? e.group : null; };
    // Website: account types to offer. From a partner link (approved IB whose plan lists groups): only the types in that plan.
    // Everyone else: the live account types that can be opened (with an MT5 group when accounts open through the MT5 API).
    function siteAccountTypes(code) {
      const all = portalCfg().account_types, pub = t => ({ id: t.id, name: t.name, desc: t.desc || "" });
      const pt = ibByCode(code), plan = pt && pt.status === "approved" ? store.get("ib_plans", pt.plan_id) : null;
      if (plan && groupMode(plan)) {
        const ids = new Set(planGroups(plan).map(e => groupByName(e.group)).filter(g => g && g.kind === "live").map(g => g.type));
        return { ib: true, types: all.filter(t => ids.has(t.id)).map(pub) };
      }
      return { ib: false, types: (mt5Mode() === "api" ? all.filter(t => t.mt5_group) : all).map(pub) };
    }
    /* ---------- Quick Start: one-page sign-up for paid campaigns and partner links (abselglobal.com/start) ----------
       Details → a 6-digit code by email (or WhatsApp once Meta approves the template) → account type, leverage, password
       → ID front/back + selfie → the KYC team approves while the customer waits (60 s on screen) → the live MT5 account
       opens and the joining bonus is approved by the same person. Additive only: the normal sign-up, KYC and account
       flow are unchanged. Only the channel the customer chose is verified; the other is confirmed later. */
    const QS_DEFAULT = { enabled: true, wait_seconds: 60, campaign_id: "", alert_emails: [], tracking: { gtm: "", ga4: "", meta: "", tiktok: "" },
      highlights: [{ v: "0.2", t: "Pips from, on ECN" }, { v: "0%", t: "Deposit fees: UPI, bank, cards, USDT" }, { v: "MT5", t: "Desktop, web and mobile" }] };
    const qsCfg = () => { const s = settings().quick_start || {}; return Object.assign(clone(QS_DEFAULT), s, { alert_emails: arr(s.alert_emails), highlights: arr(s.highlights).length ? s.highlights : clone(QS_DEFAULT.highlights) }); };
    const QS_HASH = (id, code) => require("crypto").createHash("sha256").update("qs-code:" + id + ":" + code).digest("hex");
    const qsWaReady = () => !!(waOtpOn() && waCfg().otp_template);
    function qsCampaign() { const cfg = qsCfg(), list = campaignsAll().filter(c => campKind(c) === "joining" && c.status === "active" && inWindow(c)); return (cfg.campaign_id && list.find(c => c.id === cfg.campaign_id)) || (cfg.campaign_id ? null : list[0]) || null; }
    function qsTypes(code) {
      const all = portalCfg().account_types, ids = siteAccountTypes(code).types.map(t => t.id);
      return all.filter(t => ids.includes(t.id)).map(t => ({ id: t.id, name: t.name, desc: t.desc || "", min_deposit: Number(t.min_deposit) || 0, currency: (arr(t.currencies)[0] || "USD"), leverages: arr(t.leverages).map(Number).filter(n => n > 0), leverage_default: defaultLeverage(t) }));
    }
    // What the page needs (public): offer, bonus terms from the campaign, account types (the partner's only), code channels
    function qsConfig(code) {
      const cfg = qsCfg(), c = qsCampaign(), pt = ibByCode(code), hrs = chatHours();
      return { enabled: cfg.enabled !== false && portalCfg().enabled !== false, wait_seconds: cfg.wait_seconds, highlights: cfg.highlights,
        bonus: c ? { amount: c.amount, expiry: expiryText(c), terms: c.terms || "", needs_kyc: c.require_kyc !== false } : null,
        partner: pt && pt.status === "approved" ? pt.code : "", types: qsTypes(code), channels: { email: true, whatsapp: qsWaReady() },
        team_open: !!hrs.open, next_open_at: hrs.next_open_at || null, legal_line: portalCfg().legal_line, risk_warning: portalCfg().risk_warning, tracking: Object.assign({}, QS_DEFAULT.tracking, cfg.tracking),
        platform_links: portalCfg().platform_links || {} };
    }
    const qsSession = token => { const h = hashToken("qs:" + String(token || "")), s = token ? store.all("qs_starts").find(z => z.token_hash === h) : null; if (!s || nowMs() - Date.parse(s.created_at) > 6 * 3600e3) throw new CrmError("This sign-up has expired. Please start again.", 410); return s; };
    function qsStep(l, step, label) { if (!l) return; l.qs = Object.assign({}, l.qs, { step, at: nowIso(), steps: Object.assign({}, (l.qs || {}).steps, { [step]: nowIso() }) }); if (label) activity(l, SYSTEM, "portal", { label: "Quick Start: " + label }); saveLead(l); }
    function qsNewCode(s, channel) {
      const now = nowMs(), sent = arr(s.sent).filter(t => now - t < 3600e3);
      if (sent.length && now - sent[sent.length - 1] < 45000) throw new CrmError(`Please wait ${Math.ceil((45000 - (now - sent[sent.length - 1])) / 1000)} seconds before asking for another code.`, 429);
      if (sent.length >= 5) throw new CrmError("Too many codes asked for. Try again in an hour.", 429);
      if (channel === "whatsapp" && !qsWaReady()) throw new CrmError("WhatsApp codes aren't available yet. Choose email.");
      const code = String(require("crypto").randomInt(0, 1000000)).padStart(6, "0");
      Object.assign(s, { channel, code_hash: QS_HASH(s.id, code), code_exp: now + 10 * 60000, tries: 0, sent: sent.concat([now]) }); store.put("qs_starts", s);
      const d = s.data, num = digits(d.phone), masked = channel === "email" ? d.email.replace(/^(.).*?(.?)@/, (m, a, b) => a + "•••" + b + "@") : d.dial_code + " ••••" + num.slice(-3);
      return { token: s.token, channel, sent_to: masked, code, email: d.email, first_name: d.first_name, dial_code: d.dial_code, phone: num, wa: channel === "whatsapp" ? { template: waCfg().otp_template, lang: waCfg().otp_lang, copy_button: waCfg().otp_copy_button } : null };
    }
    function qsStart(data = {}, meta = {}) {
      if (qsConfig(data.ib).enabled === false) throw new CrmError("Sign-up is closed right now.");
      const email = lc(data.email).slice(0, 160);
      const d = { first_name: clean(data.first_name, 60), last_name: clean(data.last_name, 60), email, dial_code: "+" + digits(data.dial_code).slice(0, 4), phone: digits(data.phone).slice(0, 15), country: clean(data.country, 80) };
      const e = {};
      if (!d.first_name) e.first_name = "Enter your first name"; if (!d.last_name) e.last_name = "Enter your last name";
      if (!EMAIL_RE.test(email)) e.email = "Enter a valid email"; if (d.phone.length < 6) e.phone = "Enter a valid mobile number"; if (!d.country) e.country = "Select your country";
      if (!data.terms) e.terms = "Accept the terms to continue";
      if (Object.keys(e).length) throw new CrmError("Please check the highlighted fields.", 422, e);
      if (store.all("clients").some(x => x.email === email)) throw new CrmError("You already have an account with this email. Log in to continue.", 409, { email: "Already registered" });
      const att = {}; ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "fbclid", "ttclid", "landing"].forEach(k => { if (data[k]) att[k] = clean(data[k], k === "landing" ? 300 : 200); });
      const ib = clean(data.ib, 12).toUpperCase().replace(/[^A-Z0-9]/g, "");
      // the lead exists from the first step, so sales see who stopped half-way
      const key = phoneKey(d.dial_code, d.phone);
      let l = store.all("leads").filter(x => !x.client_id && (x.email === email || (key.length >= 7 && x.phone_key === key))).sort((a, b) => (a.email === email ? 0 : 1) - (b.email === email ? 0 : 1) || b.created_at.localeCompare(a.created_at))[0];
      if (!l) l = createLead(SYSTEM, Object.assign({ firstName: d.first_name, lastName: d.last_name, email, dialCode: d.dial_code, phone: d.phone, country: d.country, form: "quick-start", interest: "Quick Start", ip: meta.ip, user_agent: meta.ua, consent: true, ib, tags: ["Quick Start"] }, att, { utm_source: lc(att.utm_source || (ib ? "ib" : "quick-start")).slice(0, 60) }), { source: "quick_start" });
      else { l.tags = [...new Set(arr(l.tags).concat(["Quick Start"]))]; Object.keys(att).forEach(k => { if (att[k] && !l[k]) l[k] = att[k]; }); if (l.ni) comeBack(l, "Started Quick Start"); if (ib) ibAttributeLead(l, ib, "quick start"); }
      l.qs = Object.assign({}, l.qs, { landing: att.landing || "", channel: null });
      const tok = randToken(), s = { id: newId("QS"), token_hash: hashToken("qs:" + tok), token: tok, lead_id: l.id, data: d, ib, att, ip: clean(meta.ip, 64), created_at: nowIso(), sent: [] };
      store.put("qs_starts", s);
      qsStep(l, "details", "details entered (" + (ib ? "partner " + ib : att.utm_source || "direct") + ")");
      const out = qsNewCode(s, data.channel === "whatsapp" ? "whatsapp" : "email"); delete s.token; store.put("qs_starts", s);
      return Object.assign(out, { token: tok });
    }
    function qsResend(token, channel) { const s = qsSession(token); if (s.verified_at) throw new CrmError("Your code is already confirmed."); const out = qsNewCode(s, channel === "whatsapp" ? "whatsapp" : channel === "email" ? "email" : s.channel); out.token = token; return out; }
    function qsCodeFailed(token) { try { const s = qsSession(token); s.sent = arr(s.sent).slice(0, -1); delete s.code_hash; store.put("qs_starts", s); } catch (e) { /* expired */ } }
    function qsVerify(token, code) {
      const s = qsSession(token); if (s.verified_at) return { ok: true, channel: s.channel };
      if (!s.code_hash || nowMs() > s.code_exp) throw new CrmError("That code has expired. Ask for a new one.");
      if ((s.tries || 0) >= 5) throw new CrmError("Too many wrong codes. Ask for a new one.");
      if (QS_HASH(s.id, digits(code)) !== s.code_hash) { s.tries = (s.tries || 0) + 1; store.put("qs_starts", s); throw new CrmError("That code isn't right. Check it and try again.", 422, { code: "Wrong code" }); }
      s.verified_at = nowIso(); delete s.code_hash; store.put("qs_starts", s);
      const l = store.get("leads", s.lead_id); if (l) { l.qs = Object.assign({}, l.qs, { channel: s.channel }); qsStep(l, "code", (s.channel === "email" ? "email" : "mobile number") + " confirmed by code"); }
      return { ok: true, channel: s.channel };
    }
    function qsCreate(token, p = {}, meta = {}) {
      const s = qsSession(token); if (!s.verified_at) throw new CrmError("Confirm your code first.");
      if (s.client_id) throw new CrmError("Your account is already created. Log in to continue.", 409);
      const t = qsTypes(s.ib).find(z => z.id === p.type); if (!t) throw new CrmError("Choose an account type.", 422, { type: "Required" });
      const lev = Number(p.leverage) || t.leverage_default; if (t.leverages.length && !t.leverages.includes(lev)) throw new CrmError("Choose a leverage.", 422, { leverage: "Required" });
      const r = portalRegister(Object.assign({}, s.data, s.att, { password: p.password, terms: true, ib: s.ib }), meta);
      const x = store.get("clients", r.client.id), now = nowIso();
      if (s.channel === "email") { x.email_verified_at = now; delete x.verify_hash; } else x.phone_verified_at = now;
      x.qs = { type: t.id, type_name: t.name, leverage: lev, channel: s.channel, started_at: s.created_at, start_id: s.id };
      store.put("clients", x); s.client_id = x.id; store.put("qs_starts", s);
      const l = leadOfClient(x); if (l) { l.tags = [...new Set(arr(l.tags).concat(["Quick Start"]))]; qsStep(l, "account", `chose ${t.name} 1:${lev} and created the client-area login`); }
      portalLog(x, `Quick Start: ${s.channel === "email" ? "email" : "mobile number"} confirmed by code; ${t.name} 1:${lev} chosen`);
      return { client: pubClient(x) };
    }
    // ID front (+ back) and selfie uploaded through the normal upload: send for the quick check while the customer waits
    function qsSubmitKyc(c) {
      const x = clientOf(c); if (!x.qs) throw new CrmError("This isn't a Quick Start sign-up.");
      if ((x.kyc || {}).status === "approved") return qsStatus(c);
      const have = new Set(store.all("files").filter(z => z.client_id === x.id && z.review !== "rejected").map(z => z.kind));
      if (!have.has("kyc_id") || !have.has("kyc_selfie")) throw new CrmError("Add a photo of your ID and a selfie first.");
      x.kyc = { status: "pending", submitted_at: nowIso(), quick: true }; x.qs.kyc_sent_at = nowIso(); store.put("clients", x);
      const l = leadOfClient(x);
      opsUsers(true).forEach(u => notify(u.id, `⚡ Quick Start: ${x.first_name} ${x.last_name} is waiting on screen for the ID check`, l ? l.id : null, "ops"));
      if (l) { qsStep(l, "kyc_sent", "ID and selfie sent; waiting for the team"); fire("documents_uploaded", l); }
      return Object.assign(qsStatus(c), { alert: { emails: qsCfg().alert_emails, name: x.first_name + " " + x.last_name, country: x.country, account: x.qs.type_name + " 1:" + x.qs.leverage } });
    }
    function qsStatus(c) {
      const x = clientOf(c), q = x.qs || {}, a = q.account_id ? store.get("accounts", q.account_id) : null;
      const claim = a ? store.all("mt5_ops").find(o => o.campaign_id && o.account_id === a.id && o.status !== "rejected") : null;
      return { first_name: x.first_name, email: x.email, channel: q.channel || "", kyc: (x.kyc || {}).status || "none", reason: (x.kyc || {}).reason || "", kyc_sent_at: q.kyc_sent_at || null, wait_seconds: qsCfg().wait_seconds, team_open: !!chatHours().open,
        email_verified: !!x.email_verified_at, phone_verified: !!x.phone_verified_at, type_name: q.type_name || "", leverage: q.leverage || null,
        account: a ? { id: a.id, status: a.status, login: a.login || "", server: a.server || "", type_name: a.type_name, leverage: a.leverage, password_ready: !!a.pw_once } : null,
        bonus: claim ? { amount: claim.amount, status: claim.status === "done" ? "credited" : claim.status === "eligible" ? "waiting" : claim.status } : null };
    }
    // After the KYC approval of a Quick Start customer: ask for the chosen live account (the server then opens it in MT5)
    function qsAfterKyc(u, clientId) {
      const x = store.get("clients", clientId); if (!x || !x.qs || x.qs.account_id || (x.kyc || {}).status !== "approved") return null;
      let a; try { a = portalRequestAccount({ id: x.id }, { type: x.qs.type, leverage: x.qs.leverage }, true); }
      catch (e) { const l = leadOfClient(x); opsUsers().forEach(z => notify(z.id, `Quick Start account for ${x.first_name} ${x.last_name} couldn't be requested: ${e.message}`, l ? l.id : null, "warn")); return null; }
      x.qs.account_id = a.id; x.qs.approved_by = u.id; store.put("clients", x);
      return { account_id: a.id, open_now: mt5Accounts() && isOps(u), approver: u };
    }
    // The joining bonus claim of a Quick Start account, approved by the person who approved the ID (when they may approve bonuses)
    function qsBonusIds(u, clientId) {
      const x = store.get("clients", clientId); if (!x || !x.qs || !x.qs.account_id || !canApproveBonus(u)) return [];
      const c = qsCampaign();
      return store.all("mt5_ops").filter(o => o.account_id === x.qs.account_id && o.status === "eligible" && o.campaign_id && (!c || o.campaign_id === c.id)).map(o => o.id);
    }
    // Quick Start (Dec 28): the joining bonus goes out at once only when every check is clean; with any warning (same phone or
    // email as another client, an open risk alert, …) it waits for a person, with the reason, in the ops app and Bonus campaigns.
    function qsBonusSplit(u, ids) {
      const clean = [], held = [];
      arr(ids).forEach(id => { const o = store.get("mt5_ops", id); if (!o) return;
        const bad = bonusChecks(o).filter(c => c.status === "fail" || c.status === "warn");
        if (!bad.length) return clean.push(id);
        o.held_reason = bad.map(c => c.label + (c.detail ? " (" + c.detail + ")" : "")).join("; ").slice(0, 400); o.held_at = nowIso(); store.put("mt5_ops", o);
        held.push({ id, why: o.held_reason });
        const x = store.get("clients", o.client_id);
        opsUsers().filter(z => canApproveBonus(z)).forEach(z => notify(z.id, `🎁 Joining bonus held for a check: ${x ? x.first_name + " " + x.last_name : o.login} · ${o.held_reason}`.slice(0, 300), x ? x.lead_id : null, "bonus"));
      });
      return { clean, held };
    }
    function qsSettingsView(u) { need(u, x => isAdmin(x) || x.role === "marketing_manager" || isOps(x)); return { cfg: qsCfg(), campaigns: campaignsAll().filter(c => campKind(c) === "joining").map(c => ({ id: c.id, name: c.name, amount: c.amount, status: c.status, running: c.status === "active" && inWindow(c) })), site_url: (settings().site_url || "https://abselglobal.com").replace(/\/+$/, ""), in_use: qsCampaign() ? qsCampaign().id : "" }; }
    function saveQsSettings(u, d = {}) {
      need(u, x => isAdmin(x) || x.role === "marketing_manager", "Only an admin or the marketing manager can change Quick Start.");
      const s = settings(), cur = qsCfg();
      const emails = (Array.isArray(d.alert_emails) ? d.alert_emails : String(d.alert_emails || "").split(/[,\s;]+/)).map(e => lc(e).slice(0, 160)).filter(e => EMAIL_RE.test(e)).slice(0, 10);
      const campaign_id = clean(d.campaign_id, 40); if (campaign_id && !campaignsAll().some(c => c.id === campaign_id)) throw new CrmError("Choose a joining bonus campaign.", 422, { campaign_id: "Invalid" });
      const hl = arr(d.highlights).slice(0, 3).map(h => ({ v: clean(h && h.v, 12), t: clean(h && h.t, 60) })).filter(h => h.v && h.t);
      const tr = d.tracking || {}, pick = (v, re) => { const x = String(v || "").trim(); return re.test(x) ? x : ""; };
      const tracking = { gtm: pick(tr.gtm, /^GTM-[A-Z0-9]{4,12}$/), ga4: pick(tr.ga4, /^G-[A-Z0-9]{4,14}$/), meta: pick(tr.meta, /^\d{8,20}$/), tiktok: pick(tr.tiktok, /^[A-Z0-9]{8,24}$/) };
      ["gtm", "ga4", "meta", "tiktok"].forEach(k => { if (String(tr[k] || "").trim() && !tracking[k]) throw new CrmError(`That ${{ gtm: "Google Tag Manager ID (GTM-XXXXXXX)", ga4: "Google Analytics ID (G-XXXXXXXX)", meta: "Meta pixel ID (numbers only)", tiktok: "TikTok pixel ID" }[k]} doesn't look right.`, 422, { [k]: "Invalid" }); });
      s.quick_start = { tracking, enabled: d.enabled !== undefined ? !!d.enabled : cur.enabled, wait_seconds: Math.max(20, Math.min(300, Math.round(Number(d.wait_seconds) || cur.wait_seconds))), campaign_id, alert_emails: emails, highlights: hl.length ? hl : cur.highlights };
      store.put("settings", s); logSecurity(u, "quick_start_settings", null, { detail: `Quick Start ${s.quick_start.enabled ? "on" : "off"}, wait ${s.quick_start.wait_seconds}s, bonus campaign ${campaign_id || "any active joining campaign"}` });
      return qsSettingsView(u);
    }
    /* ---------- Risk Centre (lib/risk.js rules): detect and report only; a person decides ----------
       Alerts are kept once per rule and person (open ones get "last seen" updates, never duplicates). Seen by admins,
       managers, operations and compliance; rules, limits and exclusions are changed by admins and managers; every
       change and review is logged. Trial mode (default on): alerts show only on screen, no emails, withdrawals are not held. */
    const RISK = require("./risk.js");
    const canRisk = u => isAdmin(u) || ["manager", "operations", "compliance"].includes(u.role);
    const canRiskEdit = u => isAdmin(u) || u.role === "manager";
    function riskCfg() {
      const s = settings().risk || {}, d = RISK.defaults(), params = {};
      Object.keys(d.params).forEach(k => { params[k] = Object.assign({}, d.params[k], (s.params || {})[k]); });
      return { params, on: Object.assign({}, d.on, s.on), groups: s.groups || {}, exclusions: arr(s.exclusions), alert_emails: arr(s.alert_emails), trial: s.trial !== false, digest_hour: s.digest_hour ?? 10, last_run_at: s.last_run_at || null, last_digest_day: s.last_digest_day || "" };
    }
    const RISK_ROLES_TXT = "Admins, managers, operations and compliance";
    function riskData() {
      const now = nowMs(), since = now - 62 * 864e5, today = new Date(now).toISOString().slice(0, 10), accs = store.all("accounts");
      const accClient = new Map(accs.map(a => [a.id, a.client_id]));
      const pays = store.all("payments");
      const flow = new Map(); pays.filter(p => p.status === "completed" && (p.completed_at || "").slice(0, 10) === today && p.account_id && ["deposit", "withdrawal"].includes(p.type)).forEach(p => flow.set(p.account_id, (flow.get(p.account_id) || 0) + (p.type === "deposit" ? 1 : -1) * Number(p.amount || 0)));
      return { now,
        clients: store.all("clients").map(x => ({ id: x.id, first_name: x.first_name, last_name: x.last_name, email: x.email, dial_code: x.dial_code, phone: x.phone, dob: x.dob || "", kyc_doc_no: x.kyc_doc_no || "", signup_ip: x.signup_ip, created_at: x.created_at, logins: arr(x.logins), security_events: arr(x.security_events), partner_id: x.partner_id || null })),
        accounts: accs.map(a => Object.assign({}, a, { risk_day: a.risk_day ? Object.assign({}, a.risk_day, { flow: flow.get(a.id) || 0 }) : null })),
        deals: store.all("mt5_deals").filter(d => !d.missing_at && Date.parse(d.time) >= since).map(d => Object.assign({}, d, { client_id: d.client_id || accClient.get(d.account_id) || null })),
        positions: store.all("mt5_positions"), payments: pays,
        ops: store.all("mt5_ops").filter(o => o.kind === "money" || o.campaign_id).map(o => Object.assign({}, o, { client_id: accClient.get(o.account_id) || null, done_at: o.finished_at, by_name: userName(o.by) })),
        partners: store.all("partners"), commissions: store.all("commissions").filter(l => Date.parse(l.created_at) >= since) };
    }
    // start-of-day equity per account (for R3), taken at the first run of each server day
    function riskDaySnap() { const today = nowIso().slice(0, 10); store.all("accounts").filter(a => a.kind === "live" && a.status === "open" && a.equity != null && (!a.risk_day || a.risk_day.day !== today)).forEach(a => { a.risk_day = { day: today, equity: a.equity }; store.put("accounts", a); }); }
    function riskExcluded(cfg, h) {
      const now = nowMs(), accLogins = arr(h.account_ids).map(id => (store.get("accounts", id) || {}).login).filter(Boolean);
      return cfg.exclusions.some(e => (!e.until || Date.parse(e.until) >= now) && (e.rules === "all" || arr(e.rules).includes(h.rule)) &&
        ((e.scope === "client" && (e.value === h.client_id || (h.values && h.values.other === e.value))) || (e.scope === "login" && accLogins.includes(e.value)) || (e.scope === "ip" && h.rule === "L3" && arr(h.values && h.values.ips).includes(e.value))));
    }
    // upsert one hit: open alert → refresh it; closed in the last 30 days → only "last seen"; otherwise a new alert
    function riskUpsert(h, cfg, now) {
      const at = nowIso(), all = store.all("risk_alerts").filter(a => a.key === h.key).sort((a, b) => b.first_at.localeCompare(a.first_at)), cur = all[0];
      const x = store.get("clients", h.client_id), l = x ? leadOfClient(x) : null;
      const base = { severity: h.severity, title: h.title, evidence: h.evidence, values: h.values, account_ids: h.account_ids, related: h.related, last_at: at };
      if (cur && ["new", "review"].includes(cur.status)) { const up = RISK.SEV_W[h.severity] > RISK.SEV_W[cur.severity]; Object.assign(cur, base, { severity: up ? h.severity : cur.severity, seen: (cur.seen || 1) + 1 }); if (up) cur.log = arr(cur.log).concat([{ at, by: "system", text: "Raised to " + h.severity }]); store.put("risk_alerts", cur); return up ? cur : null; }
      if (cur && now - Date.parse(cur.reviewed_at || cur.last_at) < 30 * 864e5) { cur.last_at = at; cur.seen = (cur.seen || 1) + 1; store.put("risk_alerts", cur); return null; }
      const a = Object.assign({ id: newId("RA"), key: h.key, rule: h.rule, name: RISK.RULES[h.rule] ? RISK.RULES[h.rule].name : h.rule, client_id: h.client_id, lead_id: l ? l.id : null, payment_id: h.payment_id || null, status: "new", first_at: at, seen: 1, trial: cfg.trial, assigned_to: null, log: [{ at, by: "system", text: "Detected by rule " + h.rule }] }, base);
      store.put("risk_alerts", a); return a;
    }
    function riskRun(opts = {}) {
      const cfg = riskCfg(), now = nowMs(); riskDaySnap();
      const out = RISK.run(riskData(), cfg), fresh = [];
      out.hits.forEach(h => { if (riskExcluded(cfg, h)) return; const a = riskUpsert(h, cfg, now); if (a) fresh.push(a); });
      const s = settings(); s.risk = Object.assign({}, s.risk, { last_run_at: nowIso(), last_counts: { hits: out.hits.length, new: fresh.length, not_checked: out.notChecked.length } }); store.put("settings", s);
      riskNotify(fresh);
      return { new: fresh.length, hits: out.hits.length, emails: cfg.trial ? [] : riskEmails(fresh.filter(a => a.severity === "High")) };
    }
    function riskNotify(list) { if (!list.length) return; const users = store.all("users").filter(u => u.active !== false && canRisk(u));
      list.filter(a => a.severity !== "Watch").forEach(a => { const x = store.get("clients", a.client_id); users.forEach(u => notify(u.id, `${a.severity === "High" ? "🚨" : "⚠️"} Risk ${a.severity}: ${a.rule} ${a.name} · ${x ? x.first_name + " " + x.last_name : ""}`, a.lead_id, "risk")); }); }
    const riskOutbox = [];
    const takeRiskMail = () => riskOutbox.splice(0);
    function riskEmails(list) { const cfg = riskCfg(); if (!list.length || !cfg.alert_emails.length || cfg.trial) return [];
      return riskOutbox.push({ to: cfg.alert_emails, subject: `Risk High: ${list.length === 1 ? list[0].rule + " " + list[0].name : list.length + " new alerts"}`, lines: list.map(a => { const x = store.get("clients", a.client_id); return `${a.rule} ${a.name} · ${x ? x.first_name + " " + x.last_name + " (" + x.email + ")" : ""}\n${a.title}\n${arr(a.evidence).join("\n")}`; }) }), []; }
    // Medium alerts: one email a day (digest hour IST); trial mode sends nothing
    function riskDigest() {
      const cfg = riskCfg(); if (cfg.trial || !cfg.alert_emails.length) return null;
      const ist = new Date(nowMs() + 5.5 * 3600e3), day = ist.toISOString().slice(0, 10); if (ist.getUTCHours() < cfg.digest_hour || cfg.last_digest_day === day) return null;
      const since = nowMs() - 24 * 3600e3, list = store.all("risk_alerts").filter(a => a.severity === "Medium" && ["new", "review"].includes(a.status) && Date.parse(a.first_at) >= since);
      const s = settings(); s.risk = Object.assign({}, s.risk, { last_digest_day: day }); store.put("settings", s);
      if (!list.length) return null;
      return { to: cfg.alert_emails, subject: `Risk daily summary: ${list.length} Medium alert${list.length > 1 ? "s" : ""}`, lines: list.map(a => { const x = store.get("clients", a.client_id); return `${a.rule} ${a.name} · ${x ? x.first_name + " " + x.last_name : ""}: ${a.title}`; }) };
    }
    // what to do: one recommended action per rule (the person still decides)
    const RISK_NEXT = { P1: "Review the client's trading; consider moving them to a different MT5 group (A-book) with the dealing desk.", P3: "Ask the client whether they use an EA/robot; check it's allowed for their account type.", P4: "Check scalping is allowed for this account type; warn the client if not.",
      P5: "Review the weekend trades with the dealing desk; consider a group with weekend restrictions.", P8: "Check swap settings for these symbols; consider swap-free rules or a different group.",
      L1: "Hold withdrawals and bonuses on both accounts until reviewed; ask both clients how they are related.", L2: "Keep one client record, block the other client area, and ask the client which is right.", L3: "Usually harmless (family, office). Confirm only if other alerts point to the same people.",
      B1: "Reject or hold the withdrawal until the bonus terms are checked; the bonus is taken back at withdrawal.", B2: "Check if the client opened a new account or deposited again after the loss.", B3: "Hold the partner's payout and review the held-back rebate lines.",
      M1: "Check the payout matches profits from real trading before approving.", M2: "Reject the withdrawal or ask why; pay back only to the original deposit method.", M4: "Reject the withdrawal; ask the client for a payout account in their own name.",
      R1: "Contact the client about risk; consider lower leverage.", R2: "Tell the account manager: the account is near stop-out.", R3: "Look at today's trades; check for news or price errors.", R4: "No action unless other alerts; note the exposure for the dealing desk.", R5: "Contact the client about risk; martingale can wipe the account.",
      S1: "Hold the withdrawal and call the client on the phone number we already had to confirm it's them.", S2: "Check the proof for the manual credit before paying out." };
    function riskPub(a) { const x = store.get("clients", a.client_id) || {}; return { id: a.id, rule: a.rule, name: a.name, severity: a.severity, status: a.status, title: a.title, client_id: a.client_id, client: (x.first_name || "") + " " + (x.last_name || ""), email: x.email || "", logins: (() => { const l = arr(a.account_ids).map(id => (store.get("accounts", id) || {}).login).filter(Boolean); return l.length ? l : store.all("accounts").filter(z => z.client_id === a.client_id && z.kind === "live" && z.login).map(z => String(z.login)); })(), first_at: a.first_at, last_at: a.last_at, seen: a.seen || 1, assigned: a.assigned_to ? userName(a.assigned_to) : "", reviewed_by: a.reviewed_by ? userName(a.reviewed_by) : "", reviewed_at: a.reviewed_at || null, payment_id: a.payment_id || null, trial: !!a.trial, lead_id: a.lead_id }; }
    function listRisk(u, f = {}) {
      need(u, canRisk, "Only " + RISK_ROLES_TXT.toLowerCase() + " can see risk alerts.");
      let rows = store.all("risk_alerts"); const open = a => ["new", "review"].includes(a.status);
      const counts = { High: 0, Medium: 0, Watch: 0 }; rows.filter(open).forEach(a => counts[a.severity]++);
      if (f.status === "open" || !f.status) rows = rows.filter(open); else if (f.status !== "all") rows = rows.filter(a => a.status === f.status);
      if (f.severity && f.severity !== "all") rows = rows.filter(a => a.severity === f.severity);
      if (f.rule) rows = rows.filter(a => a.rule === f.rule);
      if (f.client_id) rows = rows.filter(a => a.client_id === f.client_id);
      if (f.q) { const q = lc(f.q); rows = rows.filter(a => { const x = store.get("clients", a.client_id) || {}; return [x.first_name + " " + x.last_name, x.email, a.rule, a.name, a.title].concat(arr(a.account_ids).map(id => (store.get("accounts", id) || {}).login)).some(v => lc(v).includes(q)); }); }
      if (f.from) rows = rows.filter(a => a.last_at >= f.from);
      rows.sort((a, b) => (open(b) - open(a)) || RISK.SEV_W[b.severity] - RISK.SEV_W[a.severity] || b.last_at.localeCompare(a.last_at));
      // people: one line per client, worst first (a case view)
      const people = new Map(); store.all("risk_alerts").filter(open).forEach(a => { const p = people.get(a.client_id) || { client_id: a.client_id, score: 0, alerts: 0, worst: "Watch", rules: new Set() }; p.alerts++; p.rules.add(a.rule); p.score += RISK.SEV_W[a.severity] * 10; if (RISK.SEV_W[a.severity] > RISK.SEV_W[p.worst]) p.worst = a.severity; people.set(a.client_id, p); });
      const cfg = riskCfg(), withdrawals = store.all("payments").filter(p => p.type === "withdrawal" && OPEN_PAY.includes(p.status) && p.risk && p.risk.results.some(r => r.status === "alert")).length;
      return { rows: rows.slice(0, 500).map(riskPub), counts, waiting_withdrawals: withdrawals, not_checked_rules: Object.entries(RISK.LATER).map(([k, v]) => ({ rule: k, why: v })), trial: cfg.trial, last_run_at: cfg.last_run_at,
        people: [...people.values()].map(p => { const x = store.get("clients", p.client_id) || {}; return { client_id: p.client_id, client: (x.first_name || "") + " " + (x.last_name || ""), score: Math.min(100, p.score), worst: p.worst, alerts: p.alerts, rules: [...p.rules].sort() }; }).sort((a, b) => b.score - a.score).slice(0, 50),
        rules: Object.fromEntries(Object.entries(RISK.RULES).map(([k, r]) => [k, { name: r.name, group: r.group }])), can_edit: canRiskEdit(u) };
    }
    function getRiskAlert(u, id) {
      need(u, canRisk, "Only " + RISK_ROLES_TXT.toLowerCase() + " can see risk alerts.");
      const a = store.get("risk_alerts", id); if (!a) throw new CrmError("Alert not found.", 404);
      const x = store.get("clients", a.client_id) || {}, l = a.lead_id ? store.get("leads", a.lead_id) : null, pt = x.partner_id ? store.get("partners", x.partner_id) : null;
      const pays = store.all("payments").filter(p => p.client_id === x.id && p.type === "withdrawal" && OPEN_PAY.includes(p.status));
      const others = store.all("risk_alerts").filter(z => z.client_id === a.client_id && z.id !== a.id && ["new", "review"].includes(z.status)).map(riskPub);
      return Object.assign(riskPub(a), { evidence: arr(a.evidence), values: a.values || {}, related: arr(a.related), log: arr(a.log).slice().reverse().map(g => Object.assign({}, g, { by: g.by === "system" ? "System" : userName(g.by) })),
        explain: (RISK.RULES[a.rule] || {}).explain || "", next: RISK_NEXT[a.rule] || "", note: a.note || "",
        who: { client_id: x.id, name: (x.first_name || "") + " " + (x.last_name || ""), email: x.email, phone: (x.dial_code || "") + " " + (x.phone || ""), country: x.country || "", kyc: (x.kyc || {}).status || "none", status: x.status, owner: l && l.owner_id ? userName(l.owner_id) : "Unassigned", partner: pt ? pt.code : "", groups: [...new Set(store.all("accounts").filter(z => z.client_id === x.id && z.group).map(z => z.group))], logins: store.all("accounts").filter(z => z.client_id === x.id && z.kind !== "demo" && z.login).map(z => String(z.login)) },
        open_withdrawals: pays.map(p => ({ id: p.id, reference: p.reference, amount: p.amount, status: p.status, created_at: p.created_at })), other_alerts: others,
        can_block: isOps(u) && x.status === "active", can_reject: isOps(u) && pays.length > 0 });
    }
    // review: assign / in review / confirm / dismiss (note required to confirm or dismiss); optional one-click follow-up done by the same person
    function reviewRisk(u, id, d = {}) {
      need(u, canRisk, "Only " + RISK_ROLES_TXT.toLowerCase() + " can review risk alerts.");
      const a = store.get("risk_alerts", id); if (!a) throw new CrmError("Alert not found.", 404);
      const note = clean(d.note, 500), at = nowIso(), act = d.action;
      if (act === "assign") { a.assigned_to = u.id; a.log = arr(a.log).concat([{ at, by: u.id, text: "Assigned to " + u.name }]); }
      else if (act === "review") { a.status = "review"; a.assigned_to = a.assigned_to || u.id; a.log = arr(a.log).concat([{ at, by: u.id, text: "In review" + (note ? ": " + note : "") }]); }
      else if (act === "confirm" || act === "dismiss") {
        if (note.length < 3) throw new CrmError("Write a short note: what you checked and decided.", 422, { note: "Required" });
        Object.assign(a, { status: act === "confirm" ? "confirmed" : "dismissed", reviewed_by: u.id, reviewed_at: at, note }); a.log = arr(a.log).concat([{ at, by: u.id, text: (act === "confirm" ? "Confirmed: " : "Dismissed: ") + note }]);
        const follow = [];
        if (act === "confirm" && d.then === "reject_withdrawal") { const pays = store.all("payments").filter(p => p.client_id === a.client_id && p.type === "withdrawal" && OPEN_PAY.includes(p.status));
          if (!pays.length) throw new CrmError("This client has no open withdrawal."); pays.forEach(p => decidePayment(u, p.id, "reject", { reason: clean(d.client_reason, 300) || "We couldn't approve this withdrawal after a review. Please contact your account manager." })); follow.push("rejected " + pays.length + " withdrawal(s)"); }
        if (act === "confirm" && d.then === "block_client") { setClientStatus(u, a.client_id, "blocked", "Risk " + a.rule + ": " + note); follow.push("blocked the client area"); }
        if (act === "confirm" && d.then === "tell_owner") { const l = a.lead_id && store.get("leads", a.lead_id); if (l && l.owner_id) notify(l.owner_id, `Risk ${a.rule} ${a.name} confirmed on your client: ${note}`, l.id, "risk"); follow.push("told the account manager"); }
        if (follow.length) a.log = arr(a.log).concat([{ at, by: u.id, text: "Then " + follow.join(", ") }]);
        if (d.also_same && act === "dismiss") store.all("risk_alerts").filter(z => z.id !== a.id && z.client_id === a.client_id && z.rule === a.rule && ["new", "review"].includes(z.status)).forEach(z => { Object.assign(z, { status: "dismissed", reviewed_by: u.id, reviewed_at: at, note }); z.log = arr(z.log).concat([{ at, by: u.id, text: "Dismissed with " + a.id + ": " + note }]); store.put("risk_alerts", z); });
      } else throw new CrmError("Unknown action.");
      store.put("risk_alerts", a);
      logSecurity(u, "risk_review", null, { detail: `${a.rule} ${a.id}: ${act}${note ? " · " + note : ""}${d.then ? " · then " + d.then : ""}` });
      return getRiskAlert(u, id);
    }
    // withdrawal check (M1, M2, M4, B1, S1, S2): stored on the request and shown in the approval box; alerts raised for what it finds
    function riskWithdrawal(id) {
      const p = store.get("payments", id); if (!p || p.type !== "withdrawal") return null;
      const cfg = riskCfg(), D = riskData(), linked = store.all("risk_alerts").some(a => a.client_id === p.client_id && ["L1", "L2"].includes(a.rule) && ["new", "review", "confirmed"].includes(a.status));
      const results = RISK.withdrawalCheck(D, cfg, p, linked), fresh = [];
      results.filter(r => r.status === "alert").forEach(r => { const h = { rule: r.rule, severity: r.severity, client_id: p.client_id, key: r.rule + ":" + p.id, payment_id: p.id, account_ids: p.account_id ? [p.account_id] : [], title: `${p.reference} $${p.amount}: ${r.text}`.slice(0, 200), evidence: [`Withdrawal ${p.reference} · $${p.amount} · ${p.method_name || p.method}`, r.text], values: { payment: p.reference }, related: [{ kind: "payment", id: p.id, label: p.reference }] };
        if (!riskExcluded(cfg, h)) { const a = riskUpsert(h, cfg, nowMs()); if (a) fresh.push(a); } });
      p.risk = { at: nowIso(), trial: cfg.trial, results }; store.put("payments", p); riskNotify(fresh);
      return { results, emails: cfg.trial ? [] : riskEmails(fresh.filter(a => a.severity === "High")) };
    }
    function riskWithdrawalView(u, id) { need(u, x => isOps(x) || canRisk(x)); const p = store.get("payments", id); if (!p) throw new CrmError("Request not found.", 404); if (!p.risk) riskWithdrawal(id); const q = store.get("payments", id);
      return { at: q.risk && q.risk.at, trial: riskCfg().trial, results: q.risk ? q.risk.results : [], high: q.risk ? q.risk.results.some(r => r.status === "alert" && r.severity === "High") : false, alerts: store.all("risk_alerts").filter(a => a.payment_id === id).map(riskPub) }; }
    // approval with a High withdrawal alert needs a reason (not in trial mode)
    function riskApprovalCheck(u, p, d) {
      if (p.type !== "withdrawal" || !p.risk || riskCfg().trial) return;
      const high = p.risk.results.filter(r => r.status === "alert" && r.severity === "High"); if (!high.length) return;
      const why = clean(d.risk_reason, 300); if (why.length < 5) throw new CrmError(`This withdrawal has ${high.length} High risk alert${high.length > 1 ? "s" : ""} (${high.map(r => r.rule).join(", ")}). Write why you still approve it.`, 422, { risk_reason: "Required" });
      store.all("risk_alerts").filter(a => a.payment_id === p.id && ["new", "review"].includes(a.status)).forEach(a => { Object.assign(a, { status: "confirmed", reviewed_by: u.id, reviewed_at: nowIso(), note: "Approved anyway: " + why }); a.log = arr(a.log).concat([{ at: nowIso(), by: u.id, text: "Withdrawal approved anyway: " + why }]); store.put("risk_alerts", a); });
      logSecurity(u, "risk_override", null, { detail: `${p.reference}: approved with High alerts (${high.map(r => r.rule).join(", ")}): ${why}` });
    }
    function riskOfClient(id) { const open = store.all("risk_alerts").filter(a => a.client_id === id && ["new", "review"].includes(a.status)); if (!open.length) return null; const worst = open.reduce((w, a) => RISK.SEV_W[a.severity] > RISK.SEV_W[w] ? a.severity : w, "Watch"); return { level: worst, open: open.length }; }
    function clientRisk(u, id) { need(u, canRisk); return { level: (riskOfClient(id) || {}).level || "None", alerts: store.all("risk_alerts").filter(a => a.client_id === id).sort((a, b) => b.last_at.localeCompare(a.last_at)).slice(0, 30).map(riskPub), later: RISK.LATER }; }
    // trial: what each rule would flag on the last 30 days, nothing saved
    function riskTrial(u) { need(u, canRisk); const cfg = riskCfg(), out = RISK.run(riskData(), cfg), per = {};
      Object.keys(RISK.RULES).forEach(k => { per[k] = { alerts: 0, clients: new Set() }; }); out.hits.filter(h => !riskExcluded(cfg, h)).forEach(h => { per[h.rule].alerts++; per[h.rule].clients.add(h.client_id); });
      const wd = store.all("payments").filter(p => p.type === "withdrawal" && Date.parse(p.created_at) >= nowMs() - 30 * 864e5), D = riskData();
      wd.forEach(p => RISK.withdrawalCheck(D, cfg, p, false).filter(r => r.status === "alert").forEach(r => { per[r.rule].alerts++; per[r.rule].clients.add(p.client_id); }));
      return { at: nowIso(), rules: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, { alerts: v.alerts, clients: v.clients.size }])), not_checked: out.notChecked.length, withdrawals_checked: wd.length }; }
    function riskSettingsView(u) { need(u, canRisk); const cfg = riskCfg();
      return { cfg: { params: cfg.params, on: cfg.on, groups: cfg.groups, exclusions: cfg.exclusions.map(e => Object.assign({}, e, { by_name: userName(e.by), label: e.scope === "client" ? (() => { const x = store.get("clients", e.value); return x ? x.first_name + " " + x.last_name : e.value; })() : e.value })), alert_emails: cfg.alert_emails, trial: cfg.trial, digest_hour: cfg.digest_hour, last_run_at: cfg.last_run_at },
        rules: Object.fromEntries(Object.entries(RISK.RULES).map(([k, r]) => [k, { name: r.name, group: r.group, explain: r.explain, sev: r.sev, when: r.when, params: Object.fromEntries(Object.entries(r.params).map(([n, v]) => [n, { label: v[1], unit: v[2], def: v[0] }])) }])),
        later: RISK.LATER, groups: [...new Set(store.all("accounts").filter(a => a.kind === "live" && a.group && /^Global\\/i.test(a.group)).map(a => a.group))].sort(), can_edit: canRiskEdit(u) }; }
    function saveRiskSettings(u, d = {}) {
      need(u, canRiskEdit, "Only admins and managers can change risk rules.");
      const s = settings(), cur = s.risk || {}, def = RISK.defaults(), changes = [];
      const cleanParams = (rule, obj) => { const o = {}; Object.keys(def.params[rule] || {}).forEach(k => { if (obj[k] === undefined || obj[k] === "" || obj[k] === null) return; const n = Number(obj[k]); if (!isFinite(n) || n < 0 || n > 1e7) throw new CrmError(`${rule}: enter a number for “${RISK.RULES[rule].params[k][1]}”.`, 422); o[k] = n; }); return o; };
      const next = Object.assign({}, cur);
      if (d.params) { next.params = Object.assign({}, cur.params); Object.keys(d.params).filter(k => RISK.RULES[k]).forEach(k => { next.params[k] = Object.assign({}, (cur.params || {})[k], cleanParams(k, d.params[k])); changes.push(k + " limits"); }); }
      if (d.on) { next.on = Object.assign({}, cur.on); Object.keys(d.on).filter(k => RISK.RULES[k]).forEach(k => { if ((cur.on || {})[k] !== !!d.on[k]) changes.push(k + (d.on[k] ? " on" : " off")); next.on[k] = !!d.on[k]; }); }
      if (d.group && d.group.name) { const g = clean(d.group.name, 80); next.groups = Object.assign({}, cur.groups); next.groups[g] = {}; Object.keys(d.group.params || {}).filter(k => RISK.RULES[k]).forEach(k => { const c = cleanParams(k, d.group.params[k]); if (Object.keys(c).length) next.groups[g][k] = c; }); if (!Object.keys(next.groups[g]).length) delete next.groups[g]; changes.push("values for " + g); }
      if (d.alert_emails !== undefined) { next.alert_emails = (Array.isArray(d.alert_emails) ? d.alert_emails : String(d.alert_emails).split(/[,\s;]+/)).map(e => lc(e)).filter(e => EMAIL_RE.test(e)).slice(0, 10); changes.push("alert emails"); }
      if (d.trial !== undefined) { next.trial = !!d.trial; changes.push("trial " + (d.trial ? "on" : "off")); }
      if (d.digest_hour !== undefined) { next.digest_hour = Math.max(0, Math.min(23, Math.round(Number(d.digest_hour) || 10))); }
      if (d.add_exclusion) { const e = d.add_exclusion, scope = ["client", "login", "ip"].includes(e.scope) ? e.scope : null, value = clean(e.value, 80), reason = clean(e.reason, 200);
        if (!scope || !value) throw new CrmError("Choose what to exclude (client, MT5 login or IP) and enter it."); if (reason.length < 3) throw new CrmError("Give the reason for the exclusion.", 422, { reason: "Required" });
        if (scope === "client" && !store.get("clients", value)) { const x = store.all("clients").find(c => c.email === lc(value)); if (!x) throw new CrmError("No client with that email."); e.value = x.id; }
        next.exclusions = arr(cur.exclusions).concat([{ id: newId("RX"), scope, value: scope === "client" ? (store.get("clients", value) ? value : e.value) : value, rules: e.rules === "all" || !arr(e.rules).length ? "all" : arr(e.rules).filter(k => RISK.RULES[k]), reason, until: /^\d{4}-\d{2}-\d{2}$/.test(e.until || "") ? e.until + "T23:59:59Z" : null, by: u.id, at: nowIso() }]); changes.push("exclusion added (" + scope + ")"); }
      if (d.remove_exclusion) { next.exclusions = arr(cur.exclusions).filter(e => e.id !== d.remove_exclusion); changes.push("exclusion removed"); }
      s.risk = next; store.put("settings", s); logSecurity(u, "risk_settings", null, { detail: changes.join(", ") || "saved" });
      return riskSettingsView(u);
    }
    /* ---------- Ops phone app (Dec 28): one feed of what needs a decision now ----------
       Every check is computed from the data at the moment it is shown, and computed AGAIN on the server when the action is sent
       (opsGate), so the phone never approves on an old picture. A check is { id, label, status, hard, detail }:
         pass    the rule is met                     fail  the rule is not met     warn  worth a look
         info    the system can't tell (no data yet) manual  only a person can check it (e.g. the photo matches the name)
       hard fail → the action is refused (the same rule the back office enforces). fail/warn → approving needs a written reason,
       kept in the security log. manual → the person ticks "I checked" before approving. */
    const OPS_POS = { kyc: ["approved"], account: ["approve"], bonus: ["approve"], withdrawal: ["approve"], deposit: ["complete"], transfer: ["complete"], money: ["approve"] };
    const liveLogins = cid => store.all("accounts").filter(z => z.client_id === cid && z.kind === "live" && z.login).map(z => String(z.login));
    const ck = (id, label, ok, o = {}) => ({ id, label, status: ok === true ? "pass" : ok === null ? "info" : o.warn ? "warn" : "fail", hard: !!o.hard && ok === false, detail: o.detail || "" });
    const ckManual = (id, label, detail) => ({ id, label, status: "manual", hard: false, detail: detail || "" });
    const ageOf = dob => { const t = Date.parse(dob); if (isNaN(t)) return null; const n = new Date(nowMs()), b = new Date(t); let a = n.getUTCFullYear() - b.getUTCFullYear();
      if (n.getUTCMonth() < b.getUTCMonth() || (n.getUTCMonth() === b.getUTCMonth() && n.getUTCDate() < b.getUTCDate())) a--; return a; };
    // other client records with this phone or email; the Risk Centre's L2 also compares documents, bank and UPI accounts
    function sameIdentity(x) {
      const pk = phoneKey(x.dial_code, x.phone), em = lc(x.email);
      const others = store.all("clients").filter(z => z.id !== x.id && z.status !== "closed" && ((pk.length >= 7 && phoneKey(z.dial_code, z.phone) === pk) || (em && lc(z.email) === em)));
      const l2 = store.all("risk_alerts").filter(a => a.client_id === x.id && a.rule === "L2" && ["new", "review", "confirmed"].includes(a.status));
      return { ids: others.map(z => z.id), names: others.map(z => (z.first_name + " " + z.last_name).trim()), l2: l2.length };
    }
    function clientChecks(x, o = {}) {
      const out = [], risk = riskOfClient(x.id), dup = sameIdentity(x);
      out.push(ck("client_active", "Client area is active (not blocked)", !x.status || x.status === "active", { hard: !!o.blockedHard, detail: x.status && x.status !== "active" ? "Status: " + x.status : "" }));
      out.push(ck("identity", "Only client with this phone, email, document and bank", !dup.names.length && !dup.l2,
        { detail: dup.names.length ? "Same phone or email as " + dup.names.slice(0, 3).join(", ") : dup.l2 ? "Duplicate identity alert (L2) in the Risk Centre" : "" }));
      if (!o.noRisk) out.push(ck("risk", "No open risk alert", !risk, { warn: !!risk && risk.level !== "High", detail: risk ? `${risk.open} open alert${risk.open > 1 ? "s" : ""}, worst ${risk.level}` : "" }));
      return out;
    }
    const kycFact = x => (x.kyc || {}).status || "not sent";
    function kycChecks(x) {
      const docs = store.all("files").filter(f => f.client_id === x.id && String(f.kind).startsWith("kyc") && f.review !== "rejected");
      const has = k => docs.some(f => f.kind === k), age = ageOf(x.dob), restricted = arr(COUNTRY_DATA.restricted).includes(x.country);
      return [
        ck("doc_id", "ID document uploaded", has("kyc_id"), { hard: true }),
        ck("doc_address", "Proof of address uploaded", has("kyc_address")),
        age === null ? ck("age", "Client is 18 or older", false, { warn: true, detail: "No date of birth on the profile" }) : ck("age", `Client is 18 or older (${age})`, age >= 18, { hard: true }),
        ck("country", "Country is not restricted", !restricted, { detail: x.country || "" }),
        ck("email", "Email verified", !!x.email_verified_at, { warn: true }),
        ck("address", "Address filled in", !!(x.address || x.city), { warn: true }),
        ...clientChecks(x),
        ...aiKycLines(x),
      ];
    }
    // KYC item: the AI's findings when it has looked at this submission (its "pass" replaces the two manual ticks)
    function aiKycLines(x) {
      const r = typeof aiCurrent === "function" ? aiCurrent(x) : null;
      if (!r || r.status !== "done" || !r.checks || !r.checks.length) return [ckManual("photo", "Photo, name and date of birth on the document match the profile", r && r.status === "running" ? "AI check running…" : r && r.error ? "AI couldn't read it: " + r.error : ""), ckManual("valid", "Document is readable and not expired")];
      const verdict = { approve: "AI: everything checks out", review: "AI: needs a person", redo: "AI: asked for new photos" }[r.decision] || "AI check";
      const out = [ck("ai", verdict, r.decision === "approve" ? true : r.decision === "redo" ? false : null, { detail: r.reasons && r.reasons.length ? r.reasons.slice(0, 3).join(" · ") : `${Math.round((r.confidence || 0) * 100)}% sure` })];
      r.checks.filter(k => ["doc", "match", "person"].includes(k.group) && k.status !== "info").forEach(k => out.push({ id: "ai_" + k.id, label: k.label, status: k.status === "pass" ? "pass" : "warn", hard: false, detail: k.detail || "" }));
      const s = r.checks.find(k => k.id === "sanctions"); if (s && s.status !== "pass" && s.status !== "info") out.push({ id: "ai_sanctions", label: s.label, status: "fail", hard: false, detail: s.detail });
      return out;
    }
    function accountChecks(a) {
      const x = store.get("clients", a.client_id) || {}, t = portalCfg().account_types.find(z => z.id === a.type);
      const group = t && (a.kind === "live" && a.ib_group ? a.ib_group : a.kind === "demo" ? t.mt5_demo_group : t.mt5_group);
      const levOk = a.kind === "demo" || !t || !arr(t.leverages).length || t.leverages.map(Number).includes(Number(a.leverage));
      const dup = dupAccountFor(a);
      return [
        ...(a.kind === "live" ? [ck("kyc", "KYC approved", (x.kyc || {}).status === "approved", { hard: true, detail: "KYC: " + kycFact(x) })] : []),
        ck("email", "Email verified", !!x.email_verified_at, { warn: true }),
        ck("group", "MT5 group is set for " + a.type_name, !!group, { hard: true, detail: group || "Set it in Client area settings → Account types" }),
        ck("leverage", `Leverage 1:${a.leverage} is allowed for ${a.type_name}`, levOk, { hard: true }),
        ck("duplicate", "Not a second account of the same type", !dup, { detail: dup }),
        ...clientChecks(x, { blockedHard: true }),
      ];
    }
    function bonusChecks(o) {
      const c = campaignsAll().find(z => z.id === o.campaign_id) || {}, kind = campKind(c), a = store.get("accounts", o.account_id) || {}, x = store.get("clients", o.client_id) || {};
      const others = store.all("mt5_ops").filter(z => z.campaign_id === o.campaign_id && z.id !== o.id && !["rejected", "failed"].includes(z.status));
      // another claim counts once it is approved or done, or if it is an older claim still waiting (then this later one is the duplicate)
      const counts = z => z.status !== "eligible" || String(z.created_at) < String(o.created_at) || (z.created_at === o.created_at && z.id < o.id);
      const same = (kind === "redeposit" ? others.filter(z => z.dep_payment_id === o.dep_payment_id) : others.filter(z => z.client_id === o.client_id)).filter(counts);
      const linked = sameIdentity(x), linkedGot = others.filter(z => linked.ids.includes(z.client_id));
      const out = [
        ck("campaign", `Campaign “${c.name || "?"}” is running`, !!c.id && c.status === "active" && inWindow(c), { hard: !c.id || c.status === "ended", detail: !c.id ? "Campaign deleted" : c.status !== "active" ? "Campaign is " + c.status : !inWindow(c) ? `Outside its dates (${c.starts_on} to ${c.ends_on || "open"})` : "" }),
        ck("account", `Live account ${o.login} is open`, a.status === "open" && a.kind === "live", { hard: true }),
        c.require_kyc === false ? ck("kyc", "KYC (not required by this campaign)", null, { detail: "KYC: " + kycFact(x) }) : ck("kyc", "KYC approved", (x.kyc || {}).status === "approved", { hard: true, detail: "KYC: " + kycFact(x) }),
        ck("once", kind === "redeposit" ? "Only bonus for this deposit" : "First claim of this campaign for this client", !same.length, { hard: true, detail: same.length ? "Already: " + same.map(z => z.id + " (" + z.status + ")").join(", ") : "" }),
        ck("linked", "No bonus from this campaign on a client with the same phone or email", !linkedGot.length, { detail: linkedGot.length ? linkedGot.length + " claim(s) on " + linked.names.join(", ") : "" }),
        c.max_claims ? ck("cap", `Campaign limit: ${others.length} of ${c.max_claims} used`, others.length < c.max_claims, { hard: true }) : ck("cap", "No campaign limit", true),
      ];
      if (kind === "joining") {
        out.push(ck("amount", `Amount $${money2(o.amount)} is the campaign amount`, money2(o.amount) === money2(c.amount), { hard: true, detail: c.amount != null ? "Campaign: $" + money2(c.amount) : "" }));
        out.push(ck("opened", "Account was opened while the campaign ran", !!c.id && inWindow(c, a.opened_at || a.created_at), { hard: true, detail: "Opened " + localDay(a.opened_at || a.created_at || nowIso()) }));
        const wd = store.all("payments").some(p => p.client_id === o.client_id && p.type === "withdrawal" && !["rejected", "cancelled"].includes(p.status));
        out.push(ck("no_wd", "Client has not asked for a withdrawal", !wd, { warn: true }));
      } else {
        const p = store.get("payments", o.dep_payment_id) || {}, want = money2(Math.min(Number(o.deposit_amount) * Number(o.percent) / 100, Number(c.max_per_deposit)));
        out.push(ck("deposit", `Deposit ${p.reference || "?"} is completed ($${money2(p.amount)})`, p.status === "completed", { hard: true, detail: p.status && p.status !== "completed" ? "Deposit is " + p.status : "" }));
        out.push(ck("chargeback", "Deposit was not charged back", !p.chargeback, { hard: true, detail: p.chargeback ? p.chargeback.reason : "" }));
        out.push(ck("amount", `Bonus $${money2(o.amount)} = ${o.percent}% of $${money2(o.deposit_amount)}, max $${money2(c.max_per_deposit)}`, money2(o.amount) === want && money2(o.deposit_amount) === money2(p.amount), { hard: true, detail: money2(o.amount) !== want ? "Should be $" + want : "" }));
        if (kind === "ftd") { const earlier = store.all("payments").some(z => z.client_id === o.client_id && z.id !== p.id && z.type === "deposit" && z.status === "completed" && String(z.completed_at || "") < String(p.completed_at || "9"));
          out.push(ck("first", "It was the client's first deposit", !earlier, { hard: true })); }
      }
      return out.concat(clientChecks(x));
    }
    function withdrawalChecks(p, u) {
      const x = store.get("clients", p.client_id) || {}, a = store.get("accounts", p.account_id) || {}, amt = Number(p.amount);
      const free = a.margin_free != null && a.margin_free !== "" ? Number(a.margin_free) : null;
      const out = [
        ck("mine", "You haven't approved it already", !arr(p.approvals).some(z => z.by === u.id), { hard: true, detail: "A second person must approve" }),
        ck("kyc", "KYC approved", (x.kyc || {}).status === "approved", { detail: "KYC: " + kycFact(x) }),
        ...((x.kyc || {}).by_ai ? [ck("ai_recheck", "KYC re-checked by a person (it was approved by the AI)", !(x.kyc || {}).recheck_needed, { hard: true, detail: (x.kyc || {}).recheck_needed ? "Open the client's documents, check them, then press \"KYC re-checked\"" : "" })] : []),
        free === null ? ck("funds", "Enough free money in MT5", null, { detail: "MT5 numbers not synced yet: check in MT5 Manager" }) : ck("funds", `Enough free money in MT5 ($${money2(free)} free)`, free >= amt, { detail: free < amt ? `Asks $${money2(amt)}` : "" }),
      ];
      if (p.type === "withdrawal") {
        let res = (p.risk && p.risk.results) || null;
        if (!res) try { res = riskWithdrawal(p.id).results; } catch (e) { res = null; }
        if (!res) out.push(ck("risk_check", "Risk checks", null, { detail: "Couldn't run the risk checks" }));
        arr(res).forEach(r => out.push(r.status === "not_checked" ? ck("risk_" + r.rule, `${r.rule} ${r.name}`, null, { detail: "Not checked: " + r.text }) : ck("risk_" + r.rule, `${r.rule} ${r.name}`, r.status === "pass", { warn: r.severity !== "High", detail: r.status === "pass" ? "" : r.text })));
      }
      return out.concat(clientChecks(x, { noRisk: p.type === "withdrawal" }));
    }
    function depositChecks(p) {
      const x = store.get("clients", p.client_id) || {}, a = store.get("accounts", p.account_id) || {}, f = p.pay_fields || {}, ref = clean(f.utr || f.reference || f.txid || (p.gateway || {}).txid || "", 120);
      const dupRef = ref ? store.all("payments").filter(z => z.id !== p.id && z.type === "deposit" && !["rejected", "cancelled"].includes(z.status) && clean((z.pay_fields || {}).utr || (z.pay_fields || {}).reference || (z.pay_fields || {}).txid || (z.gateway || {}).txid || "", 120).toUpperCase() === ref.toUpperCase()) : [];
      const gw = p.gateway && Number(p.gateway.paid) > 0;
      return [
        ck("account", `Live account ${a.login || "?"} is open`, a.status === "open" && a.kind === "live", { hard: true }),
        ref ? ck("ref_unique", `Reference ${ref} not used on another deposit`, !dupRef.length, { hard: dupRef.some(z => z.status === "completed"), detail: dupRef.length ? "Also on " + dupRef.map(z => z.reference + " (" + z.status + ")").join(", ") : "" })
            : ck("ref_unique", "Client gave a payment reference (UTR / transaction)", false, { warn: true }),
        gw ? ck("received", `Gateway says paid: $${money2(p.gateway.paid)}`, true) : ckManual("received", `The money arrived in our account (${p.method_name || p.method}${ref ? ", reference " + ref : ""})`, "Check the bank or UPI statement before confirming"),
        gw ? ck("amount", `Paid amount matches the request ($${money2(p.amount)})`, Math.abs(Number(p.gateway.paid) - Number(p.amount)) < 0.01, { warn: true }) : ckManual("amount", `The amount received is $${money2(p.amount)} (or its INR value)`),
        ck("kyc", "KYC approved", (x.kyc || {}).status === "approved", { warn: true, detail: "KYC: " + kycFact(x) }),
        ...clientChecks(x),
      ];
    }
    function moneyChecks(o, u) {
      const a = store.get("accounts", o.account_id) || {}, x = store.get("clients", a.client_id) || {};
      return [
        ck("admin", "You are an admin (second approval)", u.role === "admin", { hard: true }),
        ck("mine", "You didn't enter or approve it", !arr(o.approvals).some(z => z.by === u.id) && o.by !== u.id, { hard: true, detail: "Another admin must approve it" }),
        ck("reason", "Reason written", clean(o.reason).length >= 5, { hard: true, detail: o.reason || "" }),
        ck("account", `Live account ${o.login} is open`, a.status === "open" && a.kind === "live", { hard: true }),
        ...clientChecks(x),
      ];
    }
    function transferChecks(p) {
      const x = store.get("clients", p.client_id) || {}, a = store.get("accounts", p.account_id) || {}, b = store.get("accounts", p.to_account_id) || {}, m = payMatch(p);
      return [
        ck("from", `From account ${a.login || "?"} is open`, a.status === "open", { hard: true }), ck("to", `To account ${b.login || "?"} is open, same client`, b.status === "open" && b.client_id === p.client_id, { hard: true }),
        !m ? ckManual("mt5", "You moved the money in MT5 Manager (out of " + (a.login || "?") + ", into " + (b.login || "?") + ")") : ck("mt5", "MT5 shows the transfer (both deals found)", !!m.ok, { detail: m.ok ? "Deal #" + m.tickets.join(", #") : m.seen ? m.warn.join("; ") : "No MT5 deal with " + m.legs.map(l => l.comment).join(" / ") + " yet: do it in MT5 Manager first" }),
        ...clientChecks(x),
      ];
    }
    const sumChecks = cs => ({ fail: cs.filter(c => c.status === "fail").length, warn: cs.filter(c => c.status === "warn").length, manual: cs.filter(c => c.status === "manual").length, info: cs.filter(c => c.status === "info").length, hard: cs.filter(c => c.hard).length });
    const nameOf = x => x ? (x.first_name + " " + x.last_name).trim() : "";
    // every item the person may act on, newest data
    function opsItems(u) {
      const out = [], add = (kind, id, o) => out.push(Object.assign({ kind, id }, o));
      if (isChatStaff(u)) store.all("chats").filter(ch => canSeeChat(u, ch) && (ch.status === "waiting" || (ch.status === "open" && ch.assigned_to === u.id && ch.unread_staff))).forEach(ch => {
        const x = store.get("clients", ch.client_id), last = chatMsgs(ch.id).filter(m => !m.internal).slice(-1)[0];
        add("chat", ch.id, { group: ch.status === "waiting" ? "waiting" : "mine", login: x ? liveLogins(x.id)[0] || "" : "", title: nameOf(x) || "Client", sub: last ? String(last.text || "").slice(0, 90) : "", since: ch.timer_from || ch.routed_at || ch.last_msg_at || ch.created_at, urgent: ch.status === "waiting", tag: ch.status === "waiting" ? "Waiting for the team" : "New message" }); });
      if (isKyc(u)) store.all("clients").filter(x => (x.kyc || {}).status === "pending").forEach(x => add("kyc", x.id, { group: "kyc", email: x.email, title: nameOf(x), sub: `${x.country || ""} · ${store.all("files").filter(f => f.client_id === x.id && String(f.kind).startsWith("kyc") && f.review === "pending").length} document(s)`, since: (x.kyc || {}).submitted_at || x.created_at, tag: (x.kyc || {}).quick ? "Quick Start (waiting on screen)" : "KYC", urgent: !!((x.kyc || {}).quick && x.qs), checks: kycChecks(x) }));
      if (isOps(u)) store.all("accounts").filter(a => a.status === "requested").forEach(a => { const x = store.get("clients", a.client_id);
        add("account", a.id, { group: "account", email: x ? x.email : "", title: nameOf(x), sub: `${a.kind === "live" ? "Live" : "Demo"} ${a.type_name} · 1:${a.leverage} · ${a.currency}`, since: a.created_at, tag: "Account opening", checks: accountChecks(a) }); });
      if (canRisk(u)) store.all("risk_alerts").filter(r => ["new", "review"].includes(r.status) && r.severity !== "Watch").forEach(r => { const x = store.get("clients", r.client_id);
        add("risk", r.id, { group: r.severity, client: nameOf(x), email: x ? x.email : "", login: (() => { const l = arr(r.account_ids).map(id => (store.get("accounts", id) || {}).login).filter(Boolean); return (l.length ? l : liveLogins(r.client_id)).join(", "); })(), title: `${r.rule} ${RISK.RULES[r.rule] ? RISK.RULES[r.rule].name : ""}`, sub: `${nameOf(x)} · ${String(r.title || "").slice(0, 80)}`, since: r.first_at, tag: r.severity, sev: r.severity, urgent: r.severity === "High" }); });
      if (canApproveBonus(u)) store.all("mt5_ops").filter(o => o.campaign_id && o.status === "eligible").forEach(o => { const c = campaignsAll().find(z => z.id === o.campaign_id) || {}, x = store.get("clients", o.client_id);
        add("bonus", o.id, { group: campKind(c), login: String(o.login || ""), title: nameOf(x), sub: `${CAMP_KIND[campKind(c)]} $${money2(o.amount)} · ${c.name || ""} · ${o.login}`, since: o.created_at, tag: CAMP_KIND[campKind(c)], amount: money2(o.amount), checks: bonusChecks(o) }); });
      if (isOps(u)) store.all("payments").filter(p => (p.type === "withdrawal" || p.type === "ib_payout") && ["pending", "first_approved"].includes(p.status) && !arr(p.approvals).some(z => z.by === u.id)).forEach(p => { const x = store.get("clients", p.client_id), ch = withdrawalChecks(p, u);
        add("withdrawal", p.id, { group: "withdrawal", login: String((store.get("accounts", p.account_id) || {}).login || ""), title: nameOf(x), sub: `${p.type === "ib_payout" ? "Partner payout" : "Withdrawal"} ${p.reference} · $${money2(p.amount)} · ${p.method_name || p.method}`, since: p.created_at, tag: p.status === "first_approved" ? "2nd approval" : p.type === "ib_payout" ? "Partner payout" : "Withdrawal", amount: money2(p.amount), urgent: ch.some(c => c.id.startsWith("risk_") && c.status === "fail"), checks: ch }); });
      if (isOps(u)) store.all("payments").filter(p => p.type === "deposit" && p.status === "pending").forEach(p => { const x = store.get("clients", p.client_id);
        add("deposit", p.id, { group: "deposit", login: String((store.get("accounts", p.account_id) || {}).login || ""), title: nameOf(x), sub: `Deposit ${p.reference} · $${money2(p.amount)} · ${p.method_name || p.method}`, since: p.created_at, tag: "Deposit to confirm", amount: money2(p.amount), checks: depositChecks(p) }); });
      if (isOps(u)) store.all("payments").filter(p => p.type === "transfer" && p.status === "pending").forEach(p => { const x = store.get("clients", p.client_id), a = store.get("accounts", p.account_id) || {}, b = store.get("accounts", p.to_account_id) || {};
        add("transfer", p.id, { group: "transfer", login: [a.login, b.login].filter(Boolean).join(" → "), title: nameOf(x), sub: `Transfer ${p.reference} · $${money2(p.amount)} · ${a.login || "?"} → ${b.login || "?"}`, since: p.created_at, tag: "Transfer", amount: money2(p.amount), checks: transferChecks(p) }); });
      if (u.role === "admin") store.all("mt5_ops").filter(o => o.kind === "money" && o.status === "awaiting_approval" && !o.campaign_id && !o.payment_id).forEach(o => { const a = store.get("accounts", o.account_id), x = a && store.get("clients", a.client_id);
        add("money", o.id, { group: "credit", login: String(o.login || ""), title: nameOf(x) || String(o.login), sub: `${MONEY_LABEL[o.type + "_" + o.direction]} $${money2(o.amount)} on ${o.login} · by ${userName(o.by)}`, since: o.created_at, tag: "Manual " + (o.type === "credit" ? "credit" : "balance"), amount: money2(o.amount), checks: moneyChecks(o, u) }); });
      return out.map(i => Object.assign(i, { wait_min: Math.max(0, Math.round((nowMs() - Date.parse(i.since || nowIso())) / 60000)), summary: i.checks ? sumChecks(i.checks) : null }));
    }
    const OPS_AREA = { chat: "chat", kyc: "kyc", account: "kyc", risk: "risk", bonus: "bonus", withdrawal: "money", deposit: "money", transfer: "money", money: "money" };
    function opsFeed(u) {
      need(u, x => isKyc(x) || canRisk(x) || isChatStaff(x) || canApproveBonus(x), "The ops app is for operations, compliance, managers and admins.");
      const items = opsItems(u).sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0) || b.wait_min - a.wait_min);
      const counts = {}; items.forEach(i => { const k = OPS_AREA[i.kind]; counts[k] = (counts[k] || 0) + 1; });
      return { at: nowIso(), user: { name: u.name, role: u.role }, counts, urgent: items.filter(i => i.urgent).length, items: items.map(i => Object.assign({}, i, { checks: undefined })) };
    }
    // the phone's background check: counts and the urgent items (it rings for new ones)
    function opsPing(u) { const f = opsFeed(u); const r = { at: f.at, counts: f.counts, total: f.items.length, urgent: f.items.filter(i => i.urgent).map(i => ({ kind: i.kind, id: i.id, title: i.title, sub: i.sub })), quiet: f.items.filter(i => !i.urgent).length };
      // what changed: the phone waits on the server until this differs from what it last saw
      r.sig = require("crypto").createHash("sha1").update(f.items.map(i => i.kind + ":" + i.id).sort().join(",")).digest("hex").slice(0, 16); return r; }
    function opsItem(u, kind, id) {
      const it = opsItems(u).find(i => i.kind === kind && i.id === id); if (!it) throw new CrmError("Already handled, or not for your role.", 404);
      const facts = [], out = Object.assign({}, it, { facts, actions: [] });
      const fx = x => { if (!x || !x.id) return; facts.push(["Client", nameOf(x)], ["Email", x.email || ""], ["Phone", (x.dial_code || "") + " " + (x.phone || "")], ["Country", x.country || ""], ["KYC", kycFact(x)]);
        const dep = sum(store.all("payments").filter(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed").map(p => Number(p.amount))); facts.push(["Deposited so far", "$" + money2(dep)]); };
      if (kind === "chat") { const ch = store.get("chats", id), x = store.get("clients", ch.client_id); fx(x);
        out.messages = chatMsgs(id).filter(m => !m.internal && m.who !== "system").slice(-30).map(m => ({ who: m.who === "client" ? nameOf(x) || "Client" : m.who === "ai" ? "AI assistant" : m.by_name || "Team", mine: m.who !== "client", text: String(m.text || ""), at: m.at }));
        out.status = ch.status; out.actions = [{ id: "reply", label: ch.assigned_to === u.id ? "Send" : "Take chat & send", needs: ["text"] }, { id: "handback", label: "Back to AI" }]; }
      if (kind === "kyc") { const x = store.get("clients", id); fx(x); facts.push(["Date of birth", x.dob || ""], ["Address", [x.address, x.city, x.zip].filter(Boolean).join(", ")]);
        out.docs = store.all("files").filter(f => f.client_id === x.id && String(f.kind).startsWith("kyc") && f.review !== "rejected").map(f => ({ id: f.id, kind: (KYC_KINDS.find(k => k.id === f.kind) || { label: f.kind }).label.split(" (")[0], type: f.type, at: f.created_at }));
        out.actions = [{ id: "approved", label: "Approve", positive: true }, { id: "resubmit", label: "Ask for new", needs: ["reason"] }, { id: "rejected", label: "Reject", needs: ["reason"], danger: true }];
        out.reasons = ["Photo is blurry or cut off", "Document expired", "Name doesn't match the profile", "Proof of address missing or older than 3 months", "Selfie doesn't match the ID"]; }
      if (kind === "account") { const a = store.get("accounts", id), x = store.get("clients", a.client_id); fx(x); facts.push(["Account", `${a.kind} ${a.type_name}`], ["Leverage", "1:" + a.leverage], ["Currency", a.currency], ["MT5 group", a.ib_group || ((portalCfg().account_types.find(z => z.id === a.type) || {})[a.kind === "demo" ? "mt5_demo_group" : "mt5_group"]) || "not set"]);
        out.actions = [{ id: "approve", label: "Approve & create in MT5", positive: true }, { id: "reject", label: "Reject", needs: ["reason"], danger: true }]; out.reason_list = reasonsFor("account", x, null); }
      if (kind === "risk") { const r = store.get("risk_alerts", id), x = store.get("clients", r.client_id), def = RISK.RULES[r.rule] || {}; fx(x);
        out.explain = def.explain || ""; out.evidence = arr(r.evidence).length ? r.evidence : [r.title]; out.next = RISK_NEXT[r.rule] || ""; out.sev = r.severity;
        out.open_withdrawals = store.all("payments").filter(p => p.client_id === r.client_id && p.type === "withdrawal" && OPEN_PAY.includes(p.status)).map(p => p.reference + " $" + money2(p.amount));
        out.actions = [{ id: "confirm", label: "Confirm risk", needs: ["note"], danger: true, then: true }, { id: "dismiss", label: "Dismiss: not a risk", needs: ["note"] }]; }
      if (kind === "bonus") { const o = store.get("mt5_ops", id), x = store.get("clients", o.client_id), c = campaignsAll().find(z => z.id === o.campaign_id) || {}; fx(x);
        facts.push(["Campaign", c.name || ""], ["Bonus", "$" + money2(o.amount) + " credit (not withdrawable)"], ["MT5 account", String(o.login)]); if (o.dep_payment_id) facts.push(["For deposit", "$" + money2(o.deposit_amount)]); if (o.held_reason) facts.push(["Held (not sent automatically)", o.held_reason]);
        out.actions = [{ id: "approve", label: "Approve bonus", positive: true }, { id: "reject", label: "Reject", needs: ["reason"], danger: true }]; }
      if (kind === "withdrawal") { const p = store.get("payments", id), x = store.get("clients", p.client_id), a = store.get("accounts", p.account_id) || {}; fx(x);
        facts.push(["Amount", "$" + money2(p.amount)], ["Method", p.method_name || p.method], ["Pay to", p.payout_details || Object.values(p.pay_fields || {}).join(" · ")], ["MT5 account", String(a.login || "")], ["Approvals", `${arr(p.approvals).length} of ${Number(p.amount) > portalCfg().second_approval_over ? 2 : 1}`]);
        out.actions = [{ id: "approve", label: arr(p.approvals).length ? "Give 2nd approval" : "Approve", positive: true }, { id: "reject", label: "Reject", needs: ["reason"], danger: true }];
        out.reason_list = reasonsFor("payment", x, p);
        if (x && (x.kyc || {}).by_ai && (x.kyc || {}).recheck_needed) { facts.push(["KYC", "Approved by the AI: look at the ID and selfie, then press KYC re-checked"]); out.actions.unshift({ id: "recheck", label: "KYC re-checked" }); } }
      if (kind === "deposit") { const p = store.get("payments", id), x = store.get("clients", p.client_id), a = store.get("accounts", p.account_id) || {}; fx(x);
        const f = p.pay_fields || {}; facts.push(["Amount", "$" + money2(p.amount)], ["Method", p.method_name || p.method], ["Client's reference", f.utr || f.reference || f.txid || "—"], ["Paid from", f.upi_id || f.account_name || f.name || "—"], ["MT5 account", String(a.login || "")]);
        out.prefill = { amount: money2(p.amount), reference: clean(f.utr || f.reference || f.txid || "", 120) };
        out.actions = [{ id: "complete", label: "Confirm & credit MT5", positive: true, needs: ["amount", "reference"] }, { id: "reject", label: "Reject", needs: ["reason"], danger: true }]; out.reason_list = reasonsFor("payment", x, p); }
      if (kind === "transfer") { const p = store.get("payments", id), x = store.get("clients", p.client_id), a = store.get("accounts", p.account_id) || {}, b = store.get("accounts", p.to_account_id) || {}, m = payMatch(p); fx(x);
        facts.push(["Amount", "$" + money2(p.amount)], ["From MT5", String(a.login || "")], ["To MT5", String(b.login || "")]); if (m && m.legs) facts.push(["MT5 comment to use", m.legs.map(l => l.comment).join(" / ")]);
        out.mt5_ticket = m && m.ok ? m.tickets.join(",") : "";
        out.actions = [{ id: "complete", label: "Mark transfer done", positive: true }, { id: "reject", label: "Reject", needs: ["reason"], danger: true }]; }
      if (kind === "money") { const o = store.get("mt5_ops", id), a = store.get("accounts", o.account_id), x = a && store.get("clients", a.client_id); fx(x);
        facts.push(["Operation", MONEY_LABEL[o.type + "_" + o.direction]], ["Amount", "$" + money2(o.amount)], ["MT5 account", String(o.login)], ["Entered by", userName(o.by)], ["Reason", o.reason || ""], ["Admin approvals", `${adminsSoFar(o)} of ${adminsNeeded(o)}`]);
        out.actions = [{ id: "approve", label: "Approve", positive: true }, { id: "reject", label: "Reject", needs: ["reason"], danger: true }]; }
      out.what = { chat: "Reply to the client. Taking the chat moves it to you; Back to AI hands it to the assistant again.",
        kyc: "Look at the documents and the checks. Approve only when the photo, name and date of birth match. Quick Start clients then get their MT5 account (and the joining bonus when everything is clean) automatically.",
        account: "Approving creates the MT5 account now and emails the client the login.",
        risk: "The system found this pattern. Read the evidence, check the client, then confirm (with an optional follow-up) or dismiss. Your note is kept.",
        bonus: `Approving sends $${it.amount || ""} credit to MT5 ${it.login || ""} now. The credit can't be withdrawn by the client.`,
        withdrawal: "Approving lets operations pay it out. Over the limit a second person must approve too.",
        deposit: "Confirm only after you see the money in our bank or UPI. Confirming credits the client's MT5 account.",
        transfer: "Move the money in MT5 Manager first (out of one account, into the other), then mark it done here.",
        money: "Second approval of a manual MT5 balance or credit change. Approving sends it to MT5 now." }[kind] || "";
      return out;
    }
    // Before an action from the phone: the checks again, now. Hard fails stop it; other problems need a reason; manual checks need a tick.
    function opsGate(u, kind, id, action, d = {}) {
      if (!OPS_POS[kind] || !OPS_POS[kind].includes(action)) return { checked: false };
      const it = opsItems(u).find(i => i.kind === kind && i.id === id); if (!it) throw new CrmError("Already handled by someone else, or not for your role. Pull down to refresh.", 409);
      const cs = it.checks || [], hard = cs.filter(c => c.hard), soft = cs.filter(c => !c.hard && (c.status === "fail" || c.status === "warn")), man = cs.filter(c => c.status === "manual");
      if (hard.length) throw new CrmError("Can't approve: " + hard.map(c => c.label + (c.detail ? " (" + c.detail + ")" : "")).join("; ") + ".", 422, { checks: "hard" });
      if (man.length && !(d.manual_ok === true || (Array.isArray(d.manual_ok) && man.every(c => d.manual_ok.includes(c.id))))) throw new CrmError("Tick what you checked yourself: " + man.map(c => c.label).join("; ") + ".", 422, { manual_ok: "Required" });
      const why = clean(d.override, 300);
      if (soft.length && why.length < 5) throw new CrmError("Some checks need attention: " + soft.map(c => c.label).join("; ") + ". Write why you approve anyway.", 422, { override: "Required" });
      if (soft.length) logSecurity(u, "ops_override", null, { detail: `${kind} ${id} ${action} with ${soft.map(c => c.id).join(", ")}: ${why}`.slice(0, 500) });
      return { checked: true, soft: soft.map(c => c.id), override: why };
    }
    /* ---------- Telegram bot (Dec 28): channel join requests → bot → Quick Start, follow-ups, broadcasts ----------
       The core decides; the server talks to Telegram. Every function that should message Telegram returns "actions"
       ({ method, params, tg, kind }) and the server sends them. Telegram rules this follows:
         · a bot may message someone who sent a join request (through our "request to join" links) for 5 minutes, until approved
         · after that, only people who pressed Start in the bot, until they block it
       Linking: the bot's "Open my account" link is /tg/<code> → /start?utm_source=telegram&utm_medium=bot&utm_campaign=<slug>
       &utm_content=tg-<code>, so the Quick Start lead carries the code and is linked to the Telegram person. */
    const TG_MSGS = {
      welcome: "👋 Welcome to {channel}, {first_name}!\n\nTap the button below and press START to claim your $100 Welcome Bonus. We'll help you set up your account step by step.",
      start: "🎁 Your $100 Welcome Bonus is waiting, {first_name}.\n\n1️⃣ Open your account (2 minutes)\n2️⃣ Verify your ID\n3️⃣ Start trading with the bonus\n\nBonus terms apply. Trading involves risk.",
      remind1: "⏰ {first_name}, your $100 Welcome Bonus is still reserved. Opening your account takes about 2 minutes.",
      remind2: "Last reminder, {first_name}: your $100 Welcome Bonus is waiting. Open your account today.",
      kyc: "✅ Account created! One step left, {first_name}: upload your ID in the client area to activate your bonus.",
      deposit: "🎉 Your account is verified, {first_name}. Make your first deposit by UPI or bank transfer in a few minutes.",
      reply: "Thanks for your message! For help, use the chat in your client area, or open your account here:",
      stop: "You won't get more messages from us. Send /start anytime to come back.",
      pinned: "🎁 Claim your $100 Welcome Bonus\n\nTap the button, press START, and we'll help you open your account step by step.\n\nBonus terms apply. Trading involves risk.",
    };
    const TG_BTN = { welcome: "🎁 Claim my $100 bonus", start: "🚀 Open my account", remind1: "🚀 Open my account", remind2: "🚀 Open my account", kyc: "🪪 Upload my ID", deposit: "💳 Make my first deposit", reply: "🚀 Open my account", pinned: "🎁 Claim my $100 bonus" };
    const tgCfg = () => { const c = settings().telegram || {}; return Object.assign({ channel: "", channel_title: "", bot_username: "", bot_id: null, followups: true, max_followups: 4, quiet_from: 21, quiet_to: 9, ib: "" }, c, { msgs: Object.assign({}, TG_MSGS, c.msgs || {}) }); };
    const canTg = u => isAdmin(u) || isMkt(u);
    const tgSite = () => (settings().site_url || "").replace(/\/+$/, "");
    const tgCode = () => { const a = "abcdefghjkmnpqrstuvwxyz23456789"; return Array.from(opts.random ? opts.random(10) : rand(10).split("").map(c => c.charCodeAt(0))).map(b => a[b % a.length]).join(""); };
    const tgSlug = s => lc(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    const tgFill = (t, tu) => String(t || "").replace(/\{first_name\}/g, (tu && tu.first_name) || "there").replace(/\{channel\}/g, tgCfg().channel_title || "our channel");
    const tgBotLink = slug => tgCfg().bot_username ? `https://t.me/${tgCfg().bot_username}?start=${encodeURIComponent(slug || "channel")}` : "";
    const tgUrl = (tu, kind) => kind === "kyc" || kind === "deposit" ? tgSite() + "/portal/" : tgSite() + "/tg/" + tu.code;
    const tgButton = (text, url) => url ? { inline_keyboard: [[{ text, url }]] } : undefined;
    function tgMsg(tu, kind, chatId) {
      const c = tgCfg(), url = kind === "welcome" ? tgBotLink(tu.campaign) : tgUrl(tu, kind);
      return { method: "sendMessage", params: { chat_id: chatId || tu.tg_id, text: tgFill(c.msgs[kind], tu).slice(0, 4000), disable_web_page_preview: true, reply_markup: tgButton(TG_BTN[kind], url) }, tg: tu.id, kind };
    }
    function tgUpsert(from, extra) {
      const id = "TG" + from.id, now = nowIso();
      const tu = store.get("tg_users", id) || { id, tg_id: from.id, code: tgCode(), created_at: now, sent: [], followups: 0, clicks: 0 };
      ["username", "first_name", "last_name"].forEach(k => { if (from[k]) tu[k] = clean(from[k], 64); }); if (from.language_code) tu.lang = clean(from.language_code, 10);
      Object.assign(tu, { updated_at: now }, extra || {});
      store.put("tg_users", tu); return tu;
    }
    const tgMark = (tu, kind) => { tu.sent = arr(tu.sent).concat([{ kind, at: nowIso() }]).slice(-40); if (["remind1", "remind2", "kyc", "deposit"].includes(kind)) tu.followups = (tu.followups || 0) + 1; store.put("tg_users", tu); };
    // A Telegram update (from the webhook). Returns the actions to send, in order.
    function tgUpdate(up) {
      const out = [], c = tgCfg();
      if (up.chat_join_request) {
        const r = up.chat_join_request, link = r.invite_link && r.invite_link.invite_link;
        const camp = link && store.all("tg_campaigns").find(z => z.invite_link === link);
        const tu = tgUpsert(r.from, {});
        if (!tu.campaign) tu.campaign = camp ? camp.slug : "channel";
        tu.join_requested_at = tu.join_requested_at || nowIso(); tu.user_chat_id = r.user_chat_id || r.from.id; store.put("tg_users", tu);
        if (!tu.blocked_at) { out.push(tgMsg(tu, "welcome", tu.user_chat_id)); tgMark(tu, "welcome"); }
        out.push({ method: "approveChatJoinRequest", params: { chat_id: r.chat.id, user_id: r.from.id }, tg: tu.id, kind: "approve" });
        return out;
      }
      if (up.my_chat_member && up.my_chat_member.chat && up.my_chat_member.chat.type === "private") {
        const st = up.my_chat_member.new_chat_member && up.my_chat_member.new_chat_member.status, tu = store.get("tg_users", "TG" + up.my_chat_member.from.id);
        if (tu) { if (st === "kicked") tu.blocked_at = nowIso(); else if (st === "member") tu.blocked_at = null; store.put("tg_users", tu); }
        return out;
      }
      const m = up.message; if (!m || !m.from || !m.chat || m.chat.type !== "private" || m.from.is_bot) return out;
      const text = String(m.text || "").trim();
      if (/^\/start\b/.test(text)) {
        const payload = text.split(/\s+/)[1] || "", slug = /^[A-Za-z0-9_-]{1,64}$/.test(payload) ? payload.toLowerCase() : "";
        const tu = tgUpsert(m.from, { blocked_at: null, stopped_at: null });
        if (!tu.campaign) tu.campaign = slug || "direct";
        if (!tu.started_at) tu.started_at = nowIso();
        store.put("tg_users", tu); out.push(tgMsg(tu, "start")); tgMark(tu, "start");
        out.push({ method: "sendMessage", params: { chat_id: tu.tg_id, text: "Optional: share your mobile number so our team can help you faster.", reply_markup: { keyboard: [[{ text: "📱 Share my number", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } }, tg: tu.id, kind: "ask_phone" });
        return out;
      }
      const tu = store.get("tg_users", "TG" + m.from.id); if (!tu) return out;
      if (/^\/stop\b/i.test(text)) { tu.stopped_at = nowIso(); store.put("tg_users", tu); out.push({ method: "sendMessage", params: { chat_id: tu.tg_id, text: c.msgs.stop, reply_markup: { remove_keyboard: true } }, tg: tu.id, kind: "stop" }); return out; }
      if (m.contact && m.contact.user_id === m.from.id) {
        const ph = digits(m.contact.phone_number); tu.phone = ph ? "+" + ph : ""; store.put("tg_users", tu);
        tgLinkOne(tu);
        out.push({ method: "sendMessage", params: { chat_id: tu.tg_id, text: "Thank you! ✅", reply_markup: { remove_keyboard: true } }, tg: tu.id, kind: "phone_saved" });
        return out;
      }
      if (text) { tu.last_text = text.slice(0, 500); tu.last_text_at = nowIso(); store.put("tg_users", tu); out.push(tgMsg(tu, "reply")); }
      return out;
    }
    // link a Telegram person to the CRM lead: by the code in the Quick Start link, else by the phone they shared
    function tgLinkOne(tu) {
      if (tu.lead_id && store.get("leads", tu.lead_id)) return tu;
      let l = store.all("leads").find(x => x.utm_content === "tg-" + tu.code);
      if (!l && tu.phone) { const k = digits(tu.phone).slice(-9); if (k.length >= 7) l = store.all("leads").find(x => x.phone_key === k); }
      if (l) { tu.lead_id = l.id; tu.linked_at = nowIso(); store.put("tg_users", tu); activity(l, SYSTEM, "portal", { label: `Telegram: @${tu.username || tu.first_name} (campaign ${tu.campaign || "direct"})` }); saveLead(l); }
      return tu;
    }
    // where this person is in the funnel, from the CRM
    function tgStage(tu) {
      const l = tu.lead_id && store.get("leads", tu.lead_id), x = l && store.all("clients").find(z => z.lead_id === l.id);
      const funded = x && store.all("payments").some(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed");
      const kyc = x && (x.kyc || {}).status;
      return { lead: l || null, client: x || null, stage: funded ? "funded" : kyc === "approved" ? "kyc" : x ? "registered" : l ? "started_signup" : tu.clicks ? "clicked" : tu.started_at ? "started" : "joined", kyc: kyc || "", funded: !!funded };
    }
    function tgClick(code) {
      const tu = store.all("tg_users").find(z => z.code === String(code || "")); if (!tu) return { url: tgSite() + "/start?utm_source=telegram&utm_medium=bot" };
      tu.clicks = (tu.clicks || 0) + 1; tu.clicked_at = tu.clicked_at || nowIso(); store.put("tg_users", tu);
      const camp = store.all("tg_campaigns").find(z => z.slug === tu.campaign), ib = (camp && camp.ib) || tgCfg().ib;
      const q = new URLSearchParams({ utm_source: "telegram", utm_medium: "bot", utm_campaign: tu.campaign || "direct", utm_content: "tg-" + tu.code }); if (ib) q.set("ib", ib);
      return { url: tgSite() + "/start?" + q.toString() };
    }
    const tgQuiet = () => { const c = tgCfg(), h = new Date(nowMs() + tz() * 60000).getUTCHours(); return c.quiet_from > c.quiet_to ? (h >= c.quiet_from || h < c.quiet_to) : (h >= c.quiet_from && h < c.quiet_to); };
    // every few minutes: link new sign-ups, then the follow-ups that are due (outside quiet hours, at most max_followups each)
    function tgFollowups() {
      const c = tgCfg(), out = [], H = 3600e3, now = nowMs(), was = (tu, k) => arr(tu.sent).find(s => s.kind === k);
      store.all("tg_users").forEach(tu => { if (!tu.lead_id) tgLinkOne(tu); });
      if (!c.followups || tgQuiet()) return out;
      store.all("tg_users").filter(tu => tu.started_at && !tu.stopped_at && !tu.blocked_at && (tu.followups || 0) < c.max_followups).forEach(tu => {
        const s = tgStage(tu), last = arr(tu.sent).filter(z => z.kind !== "ask_phone").slice(-1)[0], since = k => { const z = was(tu, k); return z ? now - Date.parse(z.at) : null; };
        if (last && now - Date.parse(last.at) < 2 * H) return; // never two of ours within 2 hours
        let kind = null;
        if (!s.client) { if (!was(tu, "remind1") && now - Date.parse(tu.clicked_at || tu.started_at) >= 2 * H) kind = "remind1"; else if (was(tu, "remind1") && !was(tu, "remind2") && since("remind1") >= 22 * H) kind = "remind2"; }
        else if (!["approved", "pending"].includes(s.kyc)) { if (!was(tu, "kyc") && now - Date.parse(s.client.created_at) >= 3 * H) kind = "kyc"; }
        else if (s.kyc === "approved" && !s.funded) { const at = Date.parse((s.client.kyc || {}).decided_at || s.client.created_at); if (!was(tu, "deposit") && now - at >= 24 * H) kind = "deposit"; }
        if (kind) { out.push(tgMsg(tu, kind)); tgMark(tu, kind); }
      });
      return out;
    }
    // the server tells us when Telegram refused a message: blocked → stop messaging that person
    function tgSendFailed(tgId, error) { const tu = store.get("tg_users", tgId); if (!tu) return; if (/blocked|deactivated|chat not found|can't initiate/i.test(String(error))) { tu.blocked_at = tu.blocked_at || nowIso(); store.put("tg_users", tu); } }
    function tgSetBot(u, d) {
      need(u, isAdmin, "Only admins can connect the Telegram bot."); const s = settings();
      s.telegram = Object.assign({}, s.telegram, { bot_id: d.bot_id || null, bot_username: clean(d.bot_username, 64), bot_name: clean(d.bot_name, 80) }, d.channel_id !== undefined ? { channel_id: d.channel_id, channel_title: clean(d.channel_title, 120) } : {});
      store.put("settings", s); logSecurity(u, "telegram_bot", null, { detail: d.bot_username ? "Bot @" + d.bot_username + " connected" : "Bot removed" }); return tgCfg();
    }
    function saveTgSettings(u, d = {}) {
      need(u, x => isAdmin(x) || isMktMgr(x), "Only an admin or the marketing manager can change the Telegram bot.");
      const s = settings(), cur = Object.assign({}, s.telegram);
      if (d.channel !== undefined) { if (!isAdmin(u)) throw new CrmError("Only admins can change the channel."); cur.channel = clean(d.channel, 80).replace(/^https?:\/\/t\.me\//i, "@").replace(/^([A-Za-z0-9_]{4,})$/, "@$1"); }
      if (d.followups !== undefined) cur.followups = !!d.followups;
      if (d.max_followups !== undefined) cur.max_followups = Math.max(0, Math.min(6, Math.round(Number(d.max_followups) || 0)));
      if (d.ib !== undefined) cur.ib = clean(d.ib, 12).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (d.msgs) { cur.msgs = Object.assign({}, cur.msgs); Object.keys(TG_MSGS).forEach(k => { if (d.msgs[k] !== undefined) { const t = String(d.msgs[k]).trim().slice(0, 1500); if (t.length < 5) throw new CrmError("A message is empty: " + k + "."); cur.msgs[k] = t; } }); }
      s.telegram = cur; store.put("settings", s); return tgView(u);
    }
    function tgView(u) {
      need(u, canTg, "Only marketing and admins can see the Telegram bot.");
      const c = tgCfg(), users = store.all("tg_users"), camps = store.all("tg_campaigns").filter(z => !z.revoked_at);
      const stages = users.map(tu => Object.assign({ tu }, tgStage(tu)));
      const funnel = slug => { const g = stages.filter(z => (slug === null || (z.tu.campaign || "direct") === slug)); const n = f => g.filter(f).length;
        return { joined: n(z => z.tu.join_requested_at), started: n(z => z.tu.started_at), clicked: n(z => z.tu.clicks), signup: n(z => z.lead), registered: n(z => z.client), kyc: n(z => z.kyc === "approved"), funded: n(z => z.funded), reachable: n(z => z.tu.started_at && !z.tu.stopped_at && !z.tu.blocked_at) }; };
      const slugs = [...new Set(camps.map(z => z.slug).concat(users.map(tu => tu.campaign || "direct")))];
      return { cfg: Object.assign({}, c, { site: tgSite() }), can_edit: isAdmin(u) || isMktMgr(u), is_admin: isAdmin(u), quiet_now: tgQuiet(), total: funnel(null),
        campaigns: slugs.map(sl => { const cp = camps.find(z => z.slug === sl); return Object.assign({ slug: sl, name: cp ? cp.name : sl, id: cp ? cp.id : null, invite_link: cp ? cp.invite_link : "", bot_link: tgBotLink(sl), ib: cp ? cp.ib || "" : "", created_at: cp ? cp.created_at : null }, funnel(sl)); }),
        people: stages.sort((a, b) => String(b.tu.updated_at).localeCompare(String(a.tu.updated_at))).slice(0, 500).map(z => ({ id: z.tu.id, name: (z.tu.first_name + " " + (z.tu.last_name || "")).trim(), username: z.tu.username || "", campaign: z.tu.campaign || "direct", joined_at: z.tu.join_requested_at || null, started_at: z.tu.started_at || null, clicks: z.tu.clicks || 0, phone: z.tu.phone ? z.tu.phone.slice(0, -4).replace(/\d/g, "•") + z.tu.phone.slice(-4) : "", stage: z.stage, lead: z.lead ? { id: z.lead.id, reference: z.lead.reference, name: z.lead.first_name + " " + z.lead.last_name } : null, followups: z.tu.followups || 0, last: arr(z.tu.sent).slice(-1)[0] || null, last_text: z.tu.last_text || "", stopped: !!z.tu.stopped_at, blocked: !!z.tu.blocked_at })),
        messages: Object.keys(TG_MSGS).map(k => ({ key: k, text: c.msgs[k], default: TG_MSGS[k], button: TG_BTN[k] || "" })) };
    }
    // a "request to join" invite link per campaign (the server creates it in Telegram, then tgCampaignLinked stores it)
    function tgCampaignPrepare(u, d = {}) {
      need(u, x => isAdmin(x) || isMktMgr(x), "Only an admin or the marketing manager can create Telegram campaign links.");
      const name = clean(d.name, 60); if (name.length < 2) throw new CrmError("Name the campaign (e.g. Telegram Ads India Dec).", 422, { name: "Required" });
      const slug = tgSlug(d.slug || name); if (!slug) throw new CrmError("Use letters or numbers in the name.", 422, { name: "Invalid" });
      if (store.all("tg_campaigns").some(z => z.slug === slug && !z.revoked_at)) throw new CrmError("A campaign with this name already exists.", 422, { name: "Already used" });
      const c = tgCfg(); if (!c.channel_id) throw new CrmError("Connect the bot and the channel first (Settings → Telegram).");
      const cp = { id: newId("TC"), name, slug, ib: clean(d.ib, 12).toUpperCase().replace(/[^A-Z0-9]/g, ""), invite_link: "", created_by: u.id, created_at: nowIso() };
      return { campaign: cp, action: { method: "createChatInviteLink", params: { chat_id: c.channel_id, name: name.slice(0, 32), creates_join_request: true } } };
    }
    function tgCampaignLinked(u, cp, link) { const z = Object.assign({}, cp, { invite_link: String(link || "") }); store.put("tg_campaigns", z); logSecurity(u, "telegram_campaign", null, { detail: `Campaign “${z.name}” link created` }); return z; }
    function tgCampaignRevoke(u, id) {
      need(u, x => isAdmin(x) || isMktMgr(x)); const z = store.get("tg_campaigns", id); if (!z || z.revoked_at) throw new CrmError("Campaign not found.", 404);
      z.revoked_at = nowIso(); store.put("tg_campaigns", z); return { action: z.invite_link ? { method: "revokeChatInviteLink", params: { chat_id: tgCfg().channel_id, invite_link: z.invite_link } } : null };
    }
    const TG_SEGMENTS = { all: "Everyone who pressed Start", not_registered: "Started, not registered yet", no_kyc: "Registered, ID not approved", no_deposit: "Verified, no deposit yet", funded: "Deposited" };
    function tgAudience(seg, campaign) {
      return store.all("tg_users").filter(tu => tu.started_at && !tu.stopped_at && !tu.blocked_at && (!campaign || (tu.campaign || "direct") === campaign)).filter(tu => { const s = tgStage(tu);
        return seg === "all" || (seg === "not_registered" && !s.client) || (seg === "no_kyc" && s.client && s.kyc !== "approved") || (seg === "no_deposit" && s.kyc === "approved" && !s.funded) || (seg === "funded" && s.funded); });
    }
    function tgBroadcast(u, d = {}) {
      need(u, x => isAdmin(x) || isMktMgr(x), "Only an admin or the marketing manager can send a Telegram broadcast.");
      if (!TG_SEGMENTS[d.segment]) throw new CrmError("Choose who gets it.", 422, { segment: "Required" });
      const text = String(d.text || "").trim().slice(0, 3500); if (text.length < 10) throw new CrmError("Write the message.", 422, { text: "Required" });
      const aud = tgAudience(d.segment, clean(d.campaign, 40)); if (d.preview) return { count: aud.length, segment: TG_SEGMENTS[d.segment] };
      if (!aud.length) throw new CrmError("Nobody in this group yet.");
      const btn = d.button === "account" ? "account" : d.button === "portal" ? "portal" : "";
      const acts = aud.map(tu => ({ method: "sendMessage", params: { chat_id: tu.tg_id, text: tgFill(text, tu), disable_web_page_preview: true, reply_markup: btn === "account" ? tgButton("🚀 Open my account", tgUrl(tu, "start")) : btn === "portal" ? tgButton("Open client area", tgSite() + "/portal/") : undefined }, tg: tu.id, kind: "broadcast" }));
      aud.forEach(tu => { tu.sent = arr(tu.sent).concat([{ kind: "broadcast", at: nowIso() }]).slice(-40); store.put("tg_users", tu); });
      logSecurity(u, "telegram_broadcast", null, { detail: `${aud.length} people · ${TG_SEGMENTS[d.segment]}: ${text.slice(0, 120)}` });
      return { count: aud.length, actions: acts };
    }
    // the pinned channel post with a button into the bot (for people who join the public channel without a request)
    function tgPinPrepare(u) {
      need(u, x => isAdmin(x) || isMktMgr(x)); const c = tgCfg(); if (!c.channel_id || !c.bot_username) throw new CrmError("Connect the bot and the channel first (Settings → Telegram).");
      return { method: "sendMessage", params: { chat_id: c.channel_id, text: c.msgs.pinned, disable_web_page_preview: true, reply_markup: tgButton(TG_BTN.pinned, tgBotLink("channel")) }, kind: "pinned" };
    }
    /* ---------- AI onboarding check (Hostinger build): the AI reads the ID and selfie (server side, lib/aikyc.js);
       here our own rules turn what it read into checks and one decision: approve, needs a person, or new photo.
       Modes: off · suggest (ops tap Approve) · off_hours (AI decides outside team hours) · always (24×7). ---------- */
    const AIKYC_DEFAULT = { mode: "suggest", min_confidence: 0.85, face_min: 0.45, cap_per_day: 200, spot_pct: 10, bonus_auto: true, redo_auto: true, max_age_days_address: 92 };
    const AI_USER = { id: "ai_kyc", role: "operations", name: "AI check", username: "ai-check", active: true };
    function aiKycCfg() { return Object.assign({}, AIKYC_DEFAULT, settings().ai_kyc || {}); }
    let REGION_ISO = null;
    function countryIso(name) {
      if (!name) return null; if (/^[A-Z]{2}$/.test(name)) return name;
      if (!REGION_ISO) { REGION_ISO = {}; try { const dn = new Intl.DisplayNames(["en"], { type: "region" }); for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) { const c = String.fromCharCode(a, b), n = dn.of(c); if (n && n !== c) REGION_ISO[lc(n).replace(/[^a-z]/g, "")] = c; } } catch (e) { /* no ICU */ }
        Object.assign(REGION_ISO, { unitedstatesofamerica: "US", usa: "US", uk: "GB", greatbritain: "GB", uae: "AE", russianfederation: "RU", southkorea: "KR", korearepublicof: "KR", vietnam: "VN", turkey: "TR", turkiye: "TR", czechrepublic: "CZ", ivorycoast: "CI" }); }
      return REGION_ISO[lc(name).replace(/[^a-z]/g, "")] || null;
    }
    const isRestricted = iso => arr(COUNTRY_DATA.restricted).some(n => countryIso(n) === iso);
    const kycSubmission = x => (x.kyc || {}).submitted_at || "";
    const aiReviewOf = x => x ? store.all("ai_reviews").filter(r => r.client_id === x.id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null : null;
    const aiCurrent = x => { const r = aiReviewOf(x); return r && r.submission === kycSubmission(x) ? r : null; };

    // Clients waiting for the AI: KYC pending, no review of this submission yet. Returns ids, oldest first.
    function aiKycQueue() {
      if (aiKycCfg().mode === "off") return [];
      return store.all("clients").filter(x => (x.kyc || {}).status === "pending" && !aiCurrent(x)).sort((a, b) => kycSubmission(a).localeCompare(kycSubmission(b))).slice(0, 10).map(x => x.id);
    }
    // What the server sends to the AI and the face service (images stay on the server and the AI provider)
    function aiKycInput(clientId) {
      const x = store.get("clients", clientId); if (!x) return null;
      const files = store.all("files").filter(f => f.client_id === x.id && String(f.kind).startsWith("kyc") && f.review !== "rejected").sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      const pick = k => files.find(f => f.kind === k), img = (label, f) => f && { label, file_id: f.id, mime: f.type, data: String(f.data).slice(String(f.data).indexOf(",") + 1) };
      const images = [img("ID_FRONT", pick("kyc_id")), img("ID_BACK", pick("kyc_id_back")), img("SELFIE", pick("kyc_selfie")), img("ADDRESS_PROOF", pick("kyc_address"))].filter(Boolean);
      return { client_id: x.id, submission: kycSubmission(x), signup_ip: x.signup_ip || (arr(x.logins)[0] || {}).ip || "", images };
    }
    function aiKycStart(clientId) {
      const x = store.get("clients", clientId); if (!x) return null;
      const r = { id: newId("AK"), client_id: x.id, submission: kycSubmission(x), status: "running", created_at: nowIso() };
      store.put("ai_reviews", r); return r;
    }
    // ai: lib/aikyc normalized result (or {error}); face: face-service answer or null; ip: {country, datacenter}; sanc: {checked, matches}
    function aiKycEvaluate(reviewId, ai, face, ip, sanc, meta = {}) {
      const r = store.get("ai_reviews", reviewId); if (!r) throw new CrmError("Review not found.", 404);
      const x = store.get("clients", r.client_id) || {}, cfg = aiKycCfg(), K = require("./aikyc.js");
      const checks = [], c = (group, id, label, ok, o = {}) => checks.push(Object.assign(ck(id, label, ok, o), { group }));
      r.model = meta.model || ""; r.ms = meta.ms || 0; r.finished_at = nowIso(); r.status = "done";
      if (!ai || ai.error) {
        r.error = ai ? ai.error : "no answer"; r.decision = "review"; r.reasons = ["The AI couldn't read the documents (" + r.error + ")"]; r.checks = []; store.put("ai_reviews", r); return r;
      }
      const d = ai.id, q = ai.quality, au = ai.authenticity, s = ai.selfie, today = localDay(nowIso());
      const docName = d.full_name || [d.given_names, d.surname].filter(Boolean).join(" ");
      const mrz = d.mrz.length ? K.parseMrz(d.mrz) : null;
      // the document
      c("doc", "type", "A real ID document" + (d.doc_name ? ` (${d.doc_name})` : ""), d.doc_kind !== "not_an_id", { hard: true });
      const core = ["full_name", "dob", "doc_number"].filter(f => d.unreadable_fields.includes(f) || (f === "full_name" ? !docName : !d[f]));
      c("doc", "readable", "Photo is sharp and every field is readable", q.readable && q.sharp && !q.glare_hides_text && !core.length, { detail: core.length ? "Can't read: " + core.join(", ").replace(/_/g, " ") : !q.sharp ? "Photo is blurry" : q.glare_hides_text ? "Light reflection hides text" : "" });
      c("doc", "corners", "Whole document in the photo", q.all_corners_visible, { warn: true });
      c("doc", "original", "Original photo, not a screen, photocopy or edited image", !au.photo_of_a_screen && !au.photocopy_or_print && !au.signs_of_editing && au.front_back_same_document !== false,
        { detail: [au.photo_of_a_screen && "photo of a screen", au.photocopy_or_print && "photocopy or print", au.signs_of_editing && "signs of editing", au.front_back_same_document === false && "front and back are different documents", au.notes].filter(Boolean).join("; ") });
      c("doc", "expiry", d.expiry ? `Not expired (valid until ${d.expiry})` : "Not expired", d.expiry ? d.expiry >= today : d.has_expiry_field ? false : null, { detail: !d.expiry && d.has_expiry_field ? "Expiry date unreadable" : !d.expiry ? "This ID has no expiry date" : "" });
      if (mrz) {
        const same = (a, b) => !a || !b || String(a).replace(/[^A-Z0-9]/gi, "").toUpperCase() === String(b).replace(/[^A-Z0-9]/gi, "").toUpperCase();
        const agree = same(mrz.fields.dob, d.dob) && same(mrz.fields.expiry, d.expiry) && same(mrz.fields.doc_number, d.doc_number);
        c("doc", "mrz", "Machine-readable lines are valid and match the printed details", mrz.valid && agree, { detail: !mrz.valid ? "Check digits don't add up: " + Object.keys(mrz.checks).filter(k => !mrz.checks[k]).join(", ") : !agree ? "Printed details differ from the machine lines" : mrz.format });
      } else c("doc", "mrz", "Machine-readable lines", null, { detail: "This document has none" });
      // matches the profile
      const nm = K.nameMatch(`${x.first_name || ""} ${x.last_name || ""}`, docName);
      c("match", "name", "Name matches the profile", nm.verdict !== "different", { detail: nm.detail });
      const dob = d.dob || (mrz && mrz.fields.dob);
      c("match", "dob", "Date of birth matches the profile", !x.dob ? null : dob ? dob === x.dob : false, { detail: !x.dob ? "No date of birth on the profile" : dob && dob !== x.dob ? `Profile ${x.dob}, ID ${dob}` : !dob ? "Not readable" : "" });
      const age = K.ageOn(dob);
      c("match", "age", age === null ? "18 or older" : `18 or older (${age})`, age === null ? false : age >= 18, { hard: age !== null && age < 18, detail: age === null ? "No date of birth to check" : "" });
      const docC = K.iso2(d.issuing_country) || (mrz && K.iso2(mrz.fields.issuing)), natC = mrz && K.iso2(mrz.fields.nationality), profC = countryIso(x.country);
      c("match", "country", "Country is accepted" + (docC ? ` (ID from ${docC})` : ""), !(docC && isRestricted(docC)) && !(natC && isRestricted(natC)) && !(profC && isRestricted(profC)), { hard: true });
      c("match", "residence", "Country on the profile fits the ID", !profC || !docC ? null : profC === docC || profC === natC ? true : null, { detail: profC && docC && profC !== docC ? `Lives in ${x.country}, ID from ${docC}: normal for expats` : "" });
      if (ai.address_proof) {
        const ap = ai.address_proof, apName = ap.name ? K.nameMatch(`${x.first_name} ${x.last_name}`, ap.name) : null, old = ap.date ? (Date.parse(today) - Date.parse(ap.date)) / 864e5 : null;
        c("match", "address", "Proof of address: same name, recent", apName && apName.verdict !== "different" && old !== null && old <= cfg.max_age_days_address, { warn: true, detail: !apName ? "Name not readable" : apName.verdict === "different" ? apName.detail : old === null ? "Date not readable" : old > cfg.max_age_days_address ? `Dated ${ap.date} (older than 3 months)` : "" });
      }
      // the person
      if (face && face.ok) {
        c("person", "face_found", "A face on the ID and exactly one face in the selfie", face.id_faces >= 1 && face.selfie_faces === 1, { detail: !face.id_faces ? "No face found on the ID" : face.selfie_faces !== 1 ? `${face.selfie_faces} faces in the selfie` : "" });
        c("person", "face", `Selfie is the same person as the ID photo${face.score != null ? ` (${Math.round(face.score * 100)}%)` : ""}`, face.score != null && face.score >= cfg.face_min, { detail: face.score == null ? "Couldn't compare" : face.score < cfg.face_min ? `Similarity ${Math.round(face.score * 100)}%, needs ${Math.round(cfg.face_min * 100)}%` : "" });
      } else c("person", "face", "Selfie is the same person as the ID photo", false, { warn: true, detail: "Face match service didn't answer" + (s.same_person_guess !== "cannot_tell" ? ` (AI's impression: ${s.same_person_guess})` : "") });
      c("person", "live", "Selfie is a live photo", s.one_real_face && s.looks_live && !s.photo_of_photo_or_screen && s.face_clearly_visible, { detail: s.photo_of_photo_or_screen ? "Looks like a photo of a photo or a screen" : !s.face_clearly_visible ? "Face not clearly visible" : !s.looks_live ? "Doesn't look like a live selfie" : "" });
      // fraud rules (our data)
      const dupe = sameIdentity(x), num = d.doc_number ? d.doc_number.replace(/[^A-Z0-9]/gi, "").toUpperCase() : "";
      const sameDoc = num.length >= 5 ? store.all("ai_reviews").filter(z => z.client_id !== x.id && z.doc_number === num).map(z => z.client_id) : [];
      const docOwners = [...new Set(sameDoc)].map(id => store.get("clients", id)).filter(Boolean);
      c("fraud", "dupe", "No other client with this phone, email or ID number", !dupe.names.length && !dupe.l2 && !docOwners.length, { detail: docOwners.length ? "Same ID number as " + docOwners.map(z => z.first_name + " " + z.last_name).join(", ") : dupe.names.length ? "Same phone or email as " + dupe.names.slice(0, 3).join(", ") : dupe.l2 ? "Duplicate identity alert in the Risk Centre" : "" });
      c("fraud", "email", "Real email address (not a throwaway one)", !K.disposable(x.email));
      if (ip && ip.known) {
        const where = ip.country, fits = !where || where === profC || where === docC || where === natC;
        c("fraud", "ip", "Connected from the client's country, not a VPN or data centre" + (where ? ` (${where})` : ""), !ip.datacenter && fits, { warn: true, detail: ip.datacenter ? "Address belongs to a data centre or VPN" : !fits ? `Connected from ${where}` : "" });
      } else c("fraud", "ip", "Connection country", null, { detail: "Not checked (no list or address)" });
      if (sanc && sanc.checked) c("fraud", "sanctions", "Not on UN or US sanctions lists", !sanc.matches.length, { hard: false, detail: sanc.matches.length ? "Possible match: " + sanc.matches.map(m => `${m.name} (${m.list} ${m.ref})`).join(", ") + ": compliance must check" : "" });
      else c("fraud", "sanctions", "Sanctions lists", null, { detail: "Lists not downloaded yet" });
      const risk = riskOfClient(x.id);
      c("fraud", "risk", "No open risk alert", !risk, { detail: risk ? `${risk.open} open, worst ${risk.level}` : "" });
      // joining bonus (what would happen)
      const claims = store.all("mt5_ops").filter(o => o.client_id === x.id && o.campaign_id && o.status === "eligible");
      const active = campaignsAll().filter(z => campKind(z) === "joining" && z.status === "active" && inWindow(z));
      c("bonus", "campaign", active.length ? `Joining bonus running: ${active.map(z => z.name).join(", ")}` : "No joining-bonus campaign running", active.length ? true : null);
      c("bonus", "first", "First joining bonus for this person and household", !dupe.ids.some(id => store.all("mt5_ops").some(o => o.client_id === id && o.campaign_id && campKind(campaignsAll().find(z => z.id === o.campaign_id) || {}) === "joining" && !["rejected", "failed"].includes(o.status))) && !docOwners.length, { warn: true });

      r.read = { doc_kind: d.doc_kind, doc_name: d.doc_name, country: docC, name: docName, dob, expiry: d.expiry, mrz: mrz ? mrz.format + (mrz.valid ? " valid" : " invalid") : null };
      r.doc_number = num; r.face = face && face.ok ? { score: face.score, id_faces: face.id_faces, selfie_faces: face.selfie_faces } : null; r.ip = ip || null;
      r.sanctions = sanc && sanc.matches ? sanc.matches : []; r.confidence = ai.confidence; r.checks = checks; r.bonus_claims = claims.map(o => o.id);
      // decision
      const kycGroups = ["doc", "match", "person", "fraud"], bad = checks.filter(k => kycGroups.includes(k.group) && (k.status === "fail" || k.status === "warn"));
      const photo = checks.filter(k => ["readable", "face_found", "type"].includes(k.id) && k.status === "fail" && !(k.id === "type" && d.doc_kind !== "not_an_id"));
      if (photo.length && !checks.some(k => k.hard && k.id !== "type")) {
        r.decision = "redo"; r.reasons = photo.map(k => k.detail || k.label);
        r.redo_text = photo.some(k => k.id === "face_found") ? "Please take a new selfie: only your face, in good light, looking at the camera." : "Your ID photo isn't clear enough. Please take it again in good light, flat on a table, with all four corners in view and no reflection.";
      } else if (bad.length || ai.confidence < cfg.min_confidence) {
        r.decision = "review"; r.reasons = bad.map(k => k.label + (k.detail ? ": " + k.detail : "")).concat(ai.confidence < cfg.min_confidence ? [`AI is only ${Math.round(ai.confidence * 100)}% sure of what it read`] : []);
      } else { r.decision = "approve"; r.reasons = []; }
      store.put("ai_reviews", r);
      return r;
    }
    // Is the AI allowed to act on its own right now? (else it only suggests)
    function aiKycMayAct(standby) {
      const cfg = aiKycCfg(); if (standby || cfg.mode === "off" || cfg.mode === "suggest") return false;
      if (cfg.mode === "off_hours" && chatHours().open) return false;
      const today = localDay(nowIso()), done = store.all("ai_reviews").filter(r => r.acted === "approved" && localDay(r.finished_at || r.created_at) === today).length;
      return done < cfg.cap_per_day;
    }
    // After evaluate: decide what to do. Returns { act: "approve"|"redo"|null, bonus: bool }
    function aiKycPlan(reviewId, standby) {
      const r = store.get("ai_reviews", reviewId), cfg = aiKycCfg(), x = r && store.get("clients", r.client_id);
      if (!r || !x || (x.kyc || {}).status !== "pending" || r.submission !== kycSubmission(x)) return { act: null };
      const may = aiKycMayAct(standby);
      if (r.decision === "approve" && may) return { act: "approve", bonus: !!cfg.bonus_auto };
      if (r.decision === "redo" && cfg.redo_auto && !standby && cfg.mode !== "off") return { act: "redo" };
      r.acted = "suggested"; store.put("ai_reviews", r); return { act: null };
    }
    function aiKycMarkApproved(reviewId) {
      const r = store.get("ai_reviews", reviewId), x = store.get("clients", r.client_id), cfg = aiKycCfg();
      x.kyc = Object.assign({}, x.kyc, { by_ai: true, ai_review_id: r.id, recheck_needed: true }); store.put("clients", x);
      r.acted = "approved"; r.spot = Math.random() * 100 < cfg.spot_pct; store.put("ai_reviews", r);
      const l = leadOfClient(x); if (l) { activity(l, AI_USER, "portal", { label: "KYC approved by the AI check (a person re-checks before the first withdrawal)" }); saveLead(l); }
      return r;
    }
    function aiKycMarkRedo(reviewId) { const r = store.get("ai_reviews", reviewId); r.acted = "asked_redo"; store.put("ai_reviews", r); return r; }
    // A person confirms an AI-approved KYC (needed before the first withdrawal is paid; also closes the spot check)
    function aiKycRecheck(u, clientId, note) {
      need(u, isKyc, "Only compliance or operations can re-check KYC.");
      const x = store.get("clients", clientId); if (!x) throw new CrmError("Client not found.", 404);
      x.kyc = Object.assign({}, x.kyc, { recheck_needed: false, rechecked_at: nowIso(), rechecked_by: u.id }); store.put("clients", x);
      const r = x.kyc.ai_review_id && store.get("ai_reviews", x.kyc.ai_review_id); if (r) { r.spot_done_by = u.id; r.spot_done_at = nowIso(); r.recheck_note = clean(note, 200); store.put("ai_reviews", r); }
      logSecurity(u, "ai_kyc_recheck", null, { detail: `KYC re-checked for ${x.first_name} ${x.last_name}` });
      return { ok: true };
    }
    const aiPub = r => r && { id: r.id, client_id: r.client_id, status: r.status, decision: r.decision, acted: r.acted || null, reasons: r.reasons || [], checks: r.checks || [], read: r.read || null, face: r.face, confidence: r.confidence, model: r.model, ms: r.ms, error: r.error || "", spot: !!r.spot, spot_done_at: r.spot_done_at || null, created_at: r.created_at, finished_at: r.finished_at };
    function aiKycView(u, f = {}) {
      need(u, x => isKyc(x) || isAdmin(x));
      const rows = store.all("ai_reviews").filter(r => r.status === "done").sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      const pick = f.filter === "spot" ? rows.filter(r => r.spot && !r.spot_done_at) : f.filter === "approved" ? rows.filter(r => r.acted === "approved") : f.filter === "review" ? rows.filter(r => r.decision === "review") : rows;
      const day = localDay(nowIso()), last7 = rows.filter(r => (Date.parse(nowIso()) - Date.parse(r.created_at)) < 7 * 864e5);
      const stat = l => ({ total: l.length, approve: l.filter(r => r.decision === "approve").length, review: l.filter(r => r.decision === "review").length, redo: l.filter(r => r.decision === "redo").length });
      return { cfg: aiKycCfg(), stats: { today: stat(rows.filter(r => localDay(r.created_at) === day)), week: stat(last7) }, spot_open: rows.filter(r => r.spot && !r.spot_done_at).length,
        rows: pick.slice(0, 200).map(r => { const x = store.get("clients", r.client_id) || {}; return Object.assign(aiPub(r), { client: `${x.first_name || ""} ${x.last_name || ""}`.trim(), email: x.email || "", kyc: kycFact(x) }); }) };
    }
    function saveAiKycSettings(u, d = {}) {
      need(u, isAdmin, "Only an admin can change the AI onboarding check.");
      const s = settings(), cur = aiKycCfg(), num = (v, lo, hi, def) => { const n = Number(v); return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
      s.ai_kyc = { mode: ["off", "suggest", "off_hours", "always"].includes(d.mode) ? d.mode : cur.mode, min_confidence: num(d.min_confidence, 0.5, 0.99, cur.min_confidence), face_min: num(d.face_min, 0.3, 0.9, cur.face_min),
        cap_per_day: Math.round(num(d.cap_per_day, 1, 5000, cur.cap_per_day)), spot_pct: Math.round(num(d.spot_pct, 0, 100, cur.spot_pct)), bonus_auto: d.bonus_auto !== undefined ? !!d.bonus_auto : cur.bonus_auto,
        redo_auto: d.redo_auto !== undefined ? !!d.redo_auto : cur.redo_auto, max_age_days_address: cur.max_age_days_address };
      store.put("settings", s); logSecurity(u, "ai_kyc_settings", null, { detail: `AI onboarding: ${s.ai_kyc.mode}, confidence ${s.ai_kyc.min_confidence}, face ${s.ai_kyc.face_min}, cap ${s.ai_kyc.cap_per_day}/day, spot ${s.ai_kyc.spot_pct}%, bonus ${s.ai_kyc.bonus_auto ? "auto" : "ops"}` });
      return aiKycView(u);
    }

    // staff view: does this account earn the IB rebate?
    function accountRebate(a) { if (!a || a.kind !== "live") return null; const x = store.get("clients", a.client_id), ip = ibPlanFor(x); if (!ip) return null;
      if (!a.group) return { ok: null, code: ip.pt.code, plan: ip.plan.name, why: "MT5 group not read yet" };
      return planGroupFor(ip.plan, a.group) ? { ok: true, code: ip.pt.code, plan: ip.plan.name } : { ok: false, code: ip.pt.code, plan: ip.plan.name, why: "not in an IB group" }; }

    /* ---------- plans ---------- */
    const rateFor = (plan, type, grp) => { const r = arr(plan && plan.rates); const hit = r.find(z => z.account_type === type && z.symbol_group === grp) || r.find(z => (z.account_type === "*" || !z.account_type) && z.symbol_group === grp); return hit ? Number(hit.per_lot) || 0 : 0; };
    const overrideFor = (plan, grp) => { const hit = arr(plan && plan.override_per_lot).find(z => z.symbol_group === grp); return hit ? Number(hit.per_lot) || 0 : 0; };
    function listIbPlans(u) { need(u, x => isPartnerships(x) || isOps(x)); return store.all("ib_plans").sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => Object.assign({}, p, { partners: store.all("partners").filter(z => z.plan_id === p.id && z.status === "approved").length })); }
    function saveIbPlan(u, p = {}) {
      need(u, isPartnerships, "Only the partnerships team can change commission plans.");
      const cur = p.id ? store.get("ib_plans", p.id) : null; if (p.id && !cur) throw new CrmError("Plan not found.", 404);
      const name = clean(p.name, 60); if (!name) throw new CrmError("Name the plan.", 422, { name: "Required" });
      const types = ["*"].concat(portalCfg().account_types.map(t => t.id)), num = (v, max = 1e6) => Math.max(0, Math.min(max, Math.round((Number(v) || 0) * 100) / 100));
      const rates = arr(p.rates).filter(r => r && SYMBOL_GROUPS.includes(r.symbol_group)).map(r => ({ account_type: types.includes(r.account_type) ? r.account_type : "*", symbol_group: r.symbol_group, per_lot: num(r.per_lot, 1000) })).slice(0, 60);
      const override_per_lot = arr(p.override_per_lot).filter(r => r && SYMBOL_GROUPS.includes(r.symbol_group)).map(r => ({ symbol_group: r.symbol_group, per_lot: num(r.per_lot, 1000) }));
      const c = p.cpa || {}, cpa = { enabled: !!c.enabled, amount: num(c.amount, 100000), min_deposit: num(c.min_deposit), min_lots: num(c.min_lots, 10000), within_days: Math.max(1, Math.min(365, Number(c.within_days) || 30)) };
      // MT5 groups in the plan (optional): one group per account type; rebate ≤ group max, override ≤ rebate
      let groups = cur ? arr(cur.groups) : [];
      if (Array.isArray(p.groups)) { const seen = new Set(), seenType = new Set(); groups = [];
        p.groups.forEach(e => { const g = groupByName(e && e.group); if (!g) throw new CrmError(`${clean(e && e.group, 80) || "A group"} isn't in Settings → MT5 groups.`, 422);
          if (!g.ib) throw new CrmError(`${g.name} isn't marked for IB plans (Settings → MT5 groups).`, 422);
          const cap = groupCap(g); if (cap == null) throw new CrmError(`Set the max rebate for ${g.name} first (Settings → MT5 groups).`, 422);
          if (seen.has(g.name)) throw new CrmError(`${g.name} is in the plan twice.`, 422); seen.add(g.name);
          if (seenType.has(g.type)) throw new CrmError(`Two groups for the same account type (${g.type}). Clients pick an account type, so a plan can have one group per type.`, 422); seenType.add(g.type);
          const rr = {}, oo = {}, short = g.name.split("\\").pop();
          SYMBOL_GROUPS.forEach(sg => { const r = num((e.rates || {})[sg], 1000), o = num((e.override || {})[sg], 1000);
            if (r > cap) throw new CrmError(`${short} ${sg}: rebate $${r} is above the group's max $${cap}.`, 422);
            if (o > r) throw new CrmError(`${short} ${sg}: override $${o} can't be more than the rebate $${r}.`, 422);
            rr[sg] = r; oo[sg] = o; });
          groups.push({ group: g.name, rates: rr, override: oo }); }); }
      const plan = Object.assign(cur || { id: newId("PL"), created_at: nowIso() }, { name, active: p.active !== false, rates, override_per_lot, cpa, groups, min_hold_seconds: Math.max(0, Math.min(86400, Number(p.min_hold_seconds ?? 120) || 0)), holdback_days: Math.max(0, Math.min(365, Number(p.holdback_days ?? 30) || 0)), updated_at: nowIso(), updated_by: u.id });
      // the change must still fit every partner on this plan, and their sub-IBs
      if (groups.length) store.all("partners").filter(z => z.plan_id === plan.id && ["approved", "suspended"].includes(z.status)).forEach(z => { checkPartnerRates(z, plan); checkSubsOf(z, plan); });
      if (groups.length) store.all("partners").filter(z => ["approved", "suspended"].includes(z.status) && z.parent_id && store.get("partners", z.parent_id) && store.get("partners", z.parent_id).plan_id === plan.id).forEach(z => {
        const par = store.get("partners", z.parent_id), pr = partnerRateProblems(z, store.get("ib_plans", z.plan_id), par, plan); if (pr.length) throw new CrmError(`Sub-IB ${z.code}: ` + pr.slice(0, 2).join(" "), 422); });
      const before = cur ? clone(cur) : null; store.put("ib_plans", plan);
      store.all("partners").filter(z => z.plan_id === plan.id).forEach(z => { ibAudit(z, u, "plan_changed", before && { rates: before.rates, override_per_lot: before.override_per_lot, cpa: before.cpa }, { rates, override_per_lot, cpa }, "Plan " + name + " edited"); store.put("partners", z); });
      return plan;
    }
    // "A 1-lot EURUSD trade pays $X to the IB and $Y to the master"
    function ibPlanPreview(u, planId, symbol, lots, type, masterPlanId) {
      need(u, x => isPartnerships(x) || isOps(x));
      const plan = store.get("ib_plans", planId), mp = masterPlanId ? store.get("ib_plans", masterPlanId) : plan, grp = symbolGroup(symbol), n = Number(lots) || 1;
      return { symbol: clean(symbol, 20), symbol_group: grp, lots: n, ib: money2(n * rateFor(plan, type || "*", grp)), master: money2(n * overrideFor(mp, grp)), cpa: plan && plan.cpa && plan.cpa.enabled ? plan.cpa.amount : 0 };
    }

    /* ---------- becoming an IB ---------- */
    function ibUploadDoc(c, f = {}) {
      const x = clientOf(c), kind = f.kind, pt = partnerOfClient(x.id);
      if (!pt || pt.kind !== "company") throw new CrmError("Company documents are for company partner applications.");
      const data = String(f.data || ""); if (!FILE_RE.test(data)) throw new CrmError("Upload a JPG, PNG, WebP image or a PDF."); if (data.length > 6.5e6) throw new CrmError("That file is too big. Keep it under 4 MB.");
      const rec = { id: newId("F"), lead_id: x.lead_id, client_id: x.id, partner_id: pt.id, kind, name: clean(f.name, 120) || kind, type: data.slice(5, data.indexOf(";")), size: Math.round(data.length * 0.75), data, created_by: "client", created_at: nowIso(), review: "pending" };
      store.put("files", rec);
      if (pt.compliance && pt.compliance.status !== "approved") { pt.compliance = Object.assign({}, pt.compliance, { status: "pending", updated_at: nowIso() }); store.put("partners", pt); }
      store.all("users").filter(z => z.active !== false && (z.role === "compliance" || z.role === "admin")).forEach(z => notify(z.id, `🏢 Company document for partner application: ${x.first_name} ${x.last_name}`, x.lead_id, "ops"));
      return { id: rec.id, kind };
    }
    function portalIbApply(c, d = {}, meta = {}) {
      const x = clientOf(c), cfg = ibCfg(); if (!cfg.enabled) throw new CrmError("The partner programme is closed right now.");
      if ((x.kyc || {}).status !== "approved") throw new CrmError("Your own documents must be approved before you apply. Upload them under Documents.");
      const cur = partnerOfClient(x.id); if (cur && cur.status !== "rejected") throw new CrmError(cur.status === "applied" ? "Your application is being reviewed." : "You're already a partner.");
      const kind = d.kind === "company" ? "company" : "individual", e = {};
      const company = kind === "company" ? { name: clean((d.company || {}).name, 120), reg_no: clean((d.company || {}).reg_no, 60), country: clean((d.company || {}).country, 80) } : null;
      if (company && !company.name) e.company_name = "Enter the company name"; if (company && !company.reg_no) e.reg_no = "Enter the registration number";
      const promotion = clean(d.promotion, 600); if (promotion.length < 10) e.promotion = "Tell us how you'll find clients";
      if (!d.accept) e.accept = "Accept the partner agreement";
      if (Object.keys(e).length) throw new CrmError("Please check the highlighted fields.", 422, e);
      const pt = Object.assign(cur || { id: newId("IB"), client_id: x.id, code: null, created_at: nowIso(), audit: [], notes: "" }, {
        status: "applied", kind, company, plan_id: null, parent_id: null, can_recruit: false, manager_id: null,
        application: { promotion, expected_clients: Math.max(0, Math.min(100000, Number(d.expected_clients) || 0)), website: clean(d.website, 200), applied_at: nowIso() },
        agreement: { version: cfg.agreement_version, accepted_at: nowIso(), ip: clean(meta.ip, 64) }, payout: { method: "mt5", account_id: "", details: "" },
        compliance: { status: kind === "company" ? "waiting" : "not_needed" }, reject_reason: "", approved_at: null, approved_by: null,
        referred_by_partner: (() => { const r = ibByCode(d.via); return r && r.status === "approved" && r.can_recruit ? r.id : null; })() });
      ibAudit(pt, null, cur ? "reapplied" : "applied", null, { kind, company }, "Applied in the client area");
      store.put("partners", pt);
      partnerUsers().forEach(z => notify(z.id, `🤝 New partner application: ${x.first_name} ${x.last_name}${company ? " (" + company.name + ")" : ""}`, x.lead_id, "partner"));
      portalLog(x, "Applied to become a partner" + (company ? " (company " + company.name + ")" : ""));
      clientMail(x, "tpl_ib_received", {});
      return ibPortalSummary(x);
    }
    const partnerRow = pt => {
      const x = store.get("clients", pt.client_id), plan = pt.plan_id ? store.get("ib_plans", pt.plan_id) : null, par = pt.parent_id ? store.get("partners", pt.parent_id) : null, parX = par && store.get("clients", par.client_id);
      const mine = store.all("clients").filter(c => c.partner_id === pt.id), month = thisPeriod(), lines = store.all("commissions").filter(l => l.partner_id === pt.id);
      return { id: pt.id, code: pt.code, status: pt.status, kind: pt.kind, company: pt.company, name: x ? x.first_name + " " + x.last_name : "", email: x ? x.email : "", country: x ? x.country : "", client_id: pt.client_id, plan_id: pt.plan_id, plan_name: plan ? plan.name : "", parent_id: pt.parent_id, parent_code: par ? par.code : "", parent_name: parX ? parX.first_name + " " + parX.last_name : "",
        can_recruit: !!pt.can_recruit, compliance: pt.compliance || {}, application: pt.application || {}, created_at: pt.created_at, approved_at: pt.approved_at, manager_id: pt.manager_id, manager_name: pt.manager_id ? userName(pt.manager_id) : "",
        clients: mine.length, ftds: mine.filter(c => store.all("payments").some(p => p.client_id === c.id && p.type === "deposit" && p.status === "completed")).length,
        lots_month: Math.round(sum(lines.filter(l => l.kind === "lot" && l.level === 1 && l.period === month && l.status !== "reversed").map(l => l.lots)) * 100) / 100,
        commission_month: money2(sum(lines.filter(l => l.period === month && l.status !== "reversed").map(l => l.amount))), subs: store.all("partners").filter(z => z.parent_id === pt.id).length, reject_reason: pt.reject_reason || "" };
    };
    function listPartners(u, f = {}) {
      need(u, x => isPartnerships(x) || isKyc(x), "The partner list is for the partnerships team.");
      let rows = store.all("partners"); const st = f.status || (mayPartners(u) ? "" : "applied");
      if (st) rows = rows.filter(p => p.status === st); if (f.plan_id) rows = rows.filter(p => p.plan_id === f.plan_id); if (f.parent_id) rows = rows.filter(p => p.parent_id === f.parent_id);
      let out = rows.map(partnerRow); const q = lc(f.q); if (q) out = out.filter(r => (r.code + " " + r.name + " " + r.email + " " + (r.company ? r.company.name : "")).toLowerCase().includes(q));
      return out.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 500);
    }
    function reviewPartnerDocs(u, id, ok, note) {
      need(u, isKyc, "Only compliance reviews partner documents.");
      const pt = store.get("partners", id); if (!pt) throw new CrmError("Partner not found.", 404); if (pt.kind !== "company") throw new CrmError("Only company partners need this review.");
      if (!ok && !clean(note)) throw new CrmError("Say what's missing.", 422, { note: "Required" });
      const before = clone(pt.compliance || {}); pt.compliance = { status: ok ? "approved" : "rejected", by: u.id, at: nowIso(), note: clean(note, 300) };
      store.all("files").filter(z => z.partner_id === pt.id && z.review === "pending").forEach(z => { z.review = ok ? "approved" : "rejected"; store.put("files", z); });
      ibAudit(pt, u, "compliance_" + pt.compliance.status, before, pt.compliance, note); store.put("partners", pt);
      partnerUsers().forEach(z => notify(z.id, `Compliance ${ok ? "approved" : "rejected"} the company documents of partner application ${pt.company ? pt.company.name : pt.id}`, null, "partner"));
      return partnerRow(pt);
    }
    // A master IB has no master (two levels)
    function checkParent(pt, parentId) {
      if (!parentId) return null; const par = store.get("partners", parentId);
      if (!par || par.status !== "approved") throw new CrmError("Choose an approved master IB.", 422, { parent_id: "Not approved" });
      if (par.id === pt.id) throw new CrmError("A partner can't be its own master.", 422, { parent_id: "Same partner" });
      if (par.parent_id) throw new CrmError("That partner is a sub-IB; a master must be top level (two levels only).", 422, { parent_id: "Sub-IB" });
      if (store.all("partners").some(z => z.parent_id === pt.id)) throw new CrmError("This partner has sub-IBs of its own, so it can't get a master.", 422, { parent_id: "Has sub-IBs" });
      return par.id;
    }
    function decidePartner(u, id, d = {}) {
      need(u, mayPartners, "Only the partnerships team or operations approve partners.");
      const pt = store.get("partners", id); if (!pt || pt.status !== "applied") throw new CrmError("This application was already decided.");
      const x = store.get("clients", pt.client_id);
      if (d.decision === "reject") {
        const why = clean(d.reason, 300); if (!why) throw new CrmError("Say why (the applicant is told).", 422, { reason: "Required" });
        Object.assign(pt, { status: "rejected", reject_reason: why, decided_at: nowIso(), decided_by: u.id }); ibAudit(pt, u, "rejected", "applied", "rejected", why); store.put("partners", pt);
        clientMail(x, "tpl_ib_rejected", { reason: why }); return partnerRow(pt);
      }
      if (d.decision !== "approve") throw new CrmError("Unknown decision.");
      if (pt.kind === "company" && (pt.compliance || {}).status !== "approved") throw new CrmError("Compliance must approve the company documents first.");
      const plan = store.get("ib_plans", d.plan_id); if (!plan || plan.active === false) throw new CrmError("Choose an active commission plan.", 422, { plan_id: "Required" });
      const parent = checkParent(pt, d.parent_id || pt.referred_by_partner || null);
      checkPartnerRates(Object.assign({}, pt, { plan_id: plan.id, parent_id: parent }), plan);
      Object.assign(pt, { status: "approved", code: pt.code || genIbCode(), plan_id: plan.id, parent_id: parent, can_recruit: !!d.can_recruit, manager_id: d.manager_id && store.get("users", d.manager_id) ? d.manager_id : u.id, approved_at: nowIso(), approved_by: u.id, reject_reason: "" });
      ibAudit(pt, u, "approved", "applied", { code: pt.code, plan: plan.name, parent_id: parent, can_recruit: pt.can_recruit }, clean(d.note, 300)); store.put("partners", pt);
      portalLog(x, `Approved as partner ${pt.code} (${plan.name})`, { by: u });
      clientMail(x, "tpl_ib_approved", { code: pt.code, link: ibLink(pt) });
      return partnerRow(pt);
    }
    function updatePartner(u, id, d = {}) {
      need(u, mayPartners, "Only the partnerships team or operations can change partners.");
      const pt = store.get("partners", id); if (!pt || !["approved", "suspended"].includes(pt.status)) throw new CrmError("Partner not found.", 404);
      const why = clean(d.reason, 300);
      if (d.plan_id !== undefined && d.plan_id !== pt.plan_id) { const plan = store.get("ib_plans", d.plan_id); if (!plan) throw new CrmError("Choose a plan.", 422, { plan_id: "Required" }); if (!why) throw new CrmError("Give a reason for the plan change.", 422, { reason: "Required" }); ibAudit(pt, u, "plan_changed", pt.plan_id, plan.id, why); pt.plan_id = plan.id; }
      if (d.parent_id !== undefined && (d.parent_id || null) !== (pt.parent_id || null)) { const par = checkParent(pt, d.parent_id || null); if (!why) throw new CrmError("Give a reason for the change of master.", 422, { reason: "Required" }); ibAudit(pt, u, "master_changed", pt.parent_id, par, why); pt.parent_id = par; }
      if (d.can_recruit !== undefined && !!d.can_recruit !== !!pt.can_recruit) { ibAudit(pt, u, "can_recruit", !!pt.can_recruit, !!d.can_recruit, why); pt.can_recruit = !!d.can_recruit; }
      if (d.manager_id !== undefined && d.manager_id !== pt.manager_id) { ibAudit(pt, u, "manager", pt.manager_id, d.manager_id, why); pt.manager_id = d.manager_id || null; }
      if (d.notes !== undefined) pt.notes = clean(d.notes, 2000);
      if (d.plan_id !== undefined || d.parent_id !== undefined) {   // a new plan drops numbers for groups it doesn't have; everything must still fit
        const plan = store.get("ib_plans", pt.plan_id); if (pt.group_rates) Object.keys(pt.group_rates).forEach(k => { if (!planGroupFor(plan, k)) delete pt.group_rates[k]; });
        checkPartnerRates(pt, plan); checkSubsOf(pt, plan); }
      if (d.status === "suspended" || d.status === "approved") {
        if (d.status !== pt.status) { if (!why) throw new CrmError("Give a reason.", 422, { reason: "Required" }); ibAudit(pt, u, d.status === "suspended" ? "suspended" : "reactivated", pt.status, d.status, why); pt.status = d.status; }
      }
      store.put("partners", pt); return partnerRow(pt);
    }
    // Only partnerships or admin can move a client to another IB (or remove the IB), with a reason. Both IBs are told, without client details.
    function ibReassignClient(u, clientId, partnerId, reason) {
      need(u, isPartnerships, "Only the partnerships manager can reassign a referred client.");
      const x = store.get("clients", clientId); if (!x) throw new CrmError("Client not found.", 404);
      const why = clean(reason, 300); if (!why) throw new CrmError("Give a reason.", 422, { reason: "Required" });
      const to = partnerId ? store.get("partners", partnerId) : null; if (partnerId && (!to || to.status !== "approved")) throw new CrmError("Choose an approved partner.");
      if (to && to.client_id === x.id) throw new CrmError("A partner can't be attributed its own account.");
      const from = x.partner_id ? store.get("partners", x.partner_id) : null; if ((from && from.id) === (to && to.id)) throw new CrmError("That's already the partner.");
      x.partner_id = to ? to.id : null; x.partner_locked_at = nowIso(); store.put("clients", x);
      const l = leadOfClient(x); if (l) { l.partner_id = x.partner_id; l.ib_client = !!to; activity(l, u, "partner", { label: `Partner changed: ${from ? from.code : "none"} → ${to ? to.code : "none"} (${why})` }); saveLead(l); }
      const ref = "client " + x.id.slice(-5).toUpperCase();
      if (from) { ibAudit(from, u, "client_moved_out", ref, to ? to.code : null, why); store.put("partners", from); ibClientMail(from, "tpl_ib_reassigned", { reason: `A referred ${ref} was moved from your account. Reason: ${why}` }); }
      if (to) { ibAudit(to, u, "client_moved_in", from ? from.code : null, ref, why); store.put("partners", to); ibClientMail(to, "tpl_ib_reassigned", { reason: `A referred ${ref} was added to your account. Reason: ${why}` }); }
      return { client_id: x.id, from: from ? from.code : null, to: to ? to.code : null };
    }

    /* ---------- links, clicks and attribution ---------- */
    const ibLink = (pt, campaign, join) => (settings().site_url || "https://abselglobal.com").replace(/\/+$/, "") + "/r/" + pt.code + (campaign ? "/" + encodeURIComponent(campaign) : "") + (join ? "?join=partner" : "");
    // /r/CODE[/campaign]: count the click (hashed IP, once per 30 minutes) and say where to send the visitor
    function ibClick(code, campaign, ipHash) {
      const pt = ibByCode(code); if (!pt || pt.status !== "approved") return { ok: false };
      const camp = clean(campaign, 60).replace(/[^\w.-]/g, "").slice(0, 60), h = clean(ipHash, 80), since = new Date(nowMs() - 30 * 60000).toISOString();
      const recent = h && store.all("ib_clicks").some(k => k.partner_id === pt.id && k.ip_hash === h && k.at >= since);
      if (!recent) store.put("ib_clicks", { id: newId("K"), partner_id: pt.id, campaign: camp, ip_hash: h, at: nowIso() });
      return { ok: true, code: pt.code, campaign: camp, counted: !recent };
    }
    // Attribute a lead to the IB whose code came with it (website link, register form, lead API, Meta, Google).
    // Never the IB's own email or phone; a lead that already has an IB keeps it (first attribution wins).
    function ibAttributeLead(l, code, how) {
      const pt = ibByCode(code); if (!pt || pt.status !== "approved" || l.partner_id) return null;
      const ib = store.get("clients", pt.client_id);
      if (ib && ((l.email && ib.email === l.email) || (l.phone_key && l.phone_key.length >= 7 && phoneKey(ib.dial_code, ib.phone) === l.phone_key) || l.client_id === ib.id)) { activity(l, SYSTEM, "partner", { label: `Partner code ${pt.code} ignored: it's the partner's own details` }); return null; }
      l.partner_id = pt.id; l.ib_client = true; l.ib_code = pt.code;
      if (!l.utm_source || l.utm_source === "client-area") { l.utm_source = "ib"; l.utm_campaign = l.utm_campaign || pt.code; }
      l.tags = [...new Set(arr(l.tags).concat(["IB client"]))];
      activity(l, SYSTEM, "partner", { label: `Referred by partner ${pt.code} (${how})` });
      return pt;
    }
    function ibAttachClient(x, l) {
      if (!l || !l.partner_id || x.partner_id) return;
      const pt = store.get("partners", l.partner_id); if (!pt || pt.client_id === x.id) return;
      x.partner_id = pt.id; x.partner_locked_at = nowIso(); store.put("clients", x);
      ibAudit(pt, null, "client_attributed", null, "client " + x.id.slice(-5).toUpperCase(), "Registered with the partner's code"); store.put("partners", pt);
      ibClientMail(pt, "tpl_ib_referral", {});
    }

    /* ---------- commission engine (runs after each deal sync; network-free) ---------- */
    const lineId = (level, ticket, ptId) => "CM" + level + "_" + ticket + "_" + ptId;
    const ipsOf = x => new Set([x && x.signup_ip].concat(arr(x && x.logins).map(g => g.ip)).filter(ip => ip && !/^(127\.|::1|::ffff:127\.)/.test(ip)));
    function ibFingerprint(x, pt) {
      const ib = store.get("clients", pt.client_id); if (!ib || !x) return false;
      const a = ipsOf(x), b = ipsOf(ib); for (const ip of a) if (b.has(ip)) return true;
      const det = c => new Set(store.all("payments").filter(p => p.client_id === c.id && p.payout_details).map(p => lc(p.payout_details).replace(/\s+/g, "")).concat(arr(c.payout_details_seen)));
      const da = det(x), db = det(ib); for (const v of da) if (v && db.has(v)) return true;
      return false;
    }
    function ibHoldFor(d, x, pt, plan) {
      const par = pt.parent_id ? store.get("partners", pt.parent_id) : null;
      if (x.id === pt.client_id || (par && par.client_id === x.id)) return ["own", IB_HOLD.own()];
      const minS = Number(plan.min_hold_seconds ?? 120) || 0;
      if (minS && d.position_id) { const open = store.all("mt5_deals").find(z => z.position_id === d.position_id && z.login === d.login && z.entry === 0 && TRADE_ACTIONS.includes(z.action)); if (open && (Date.parse(d.time) - Date.parse(open.time)) / 1000 < minS) return ["short", IB_HOLD.short(minS >= 120 && minS % 60 === 0 ? minS / 60 + " minutes" : minS + " seconds")]; }
      if (ibFingerprint(x, pt)) return ["fingerprint", IB_HOLD.fingerprint()];
      return null;
    }
    function ibLine(pt, o) {
      const id = o.id; if (store.get("commissions", id)) return null;
      const line = Object.assign({ id, partner_id: pt.id, level: 1, kind: "lot", client_id: null, account_id: null, deal_ticket: null, symbol: "", symbol_group: "", lots: 0, rate: 0, amount: 0, period: thisPeriod(), status: "pending", hold_reason: "", hold_code: "", payout_id: null, created_at: nowIso(), decided_by: null }, o);
      store.put("commissions", line); return line;
    }
    function ibDealLines(d) {
      const x = store.get("clients", d.client_id); if (!x || !x.partner_id) return 0;
      const pt = store.get("partners", x.partner_id); if (!pt || pt.status !== "approved") return 0;   // suspended: no new lines
      if (x.partner_locked_at && d.time < x.partner_locked_at) return 0;                                // only trades after attribution
      const a = store.get("accounts", d.account_id); if (!a || a.kind !== "live") return 0;
      const plan = store.get("ib_plans", pt.plan_id); if (!plan) return 0;
      const grp = symbolGroup(d.symbol), period = periodOf(d.time), hold = ibHoldFor(d, x, pt, plan); let n = 0;
      const base = { client_id: x.id, account_id: a.id, deal_ticket: d.ticket, symbol: d.symbol, symbol_group: grp, lots: d.lots, period, status: hold ? "held" : "pending", hold_code: hold ? hold[0] : "", hold_reason: hold ? hold[1] : "", deal_time: d.time };
      const r1 = groupMode(plan) ? rateG(pt, plan, a.group, grp) || 0 : rateFor(plan, a.type, grp); if (r1 > 0 && ibLine(pt, Object.assign({ id: lineId(1, d.ticket, pt.id), level: 1, rate: r1, amount: money2(d.lots * r1) }, base))) n++;
      const par = pt.parent_id ? store.get("partners", pt.parent_id) : null;
      if (par && par.status === "approved") { const pplan = store.get("ib_plans", par.plan_id), r2 = groupMode(pplan) ? (groupMode(plan) && !planGroupFor(plan, a.group) ? 0 : overrideG(pplan, a.group, grp)) : overrideFor(pplan, grp); if (r2 > 0 && ibLine(par, Object.assign({ id: lineId(2, d.ticket, par.id), level: 2, rate: r2, amount: money2(d.lots * r2), via_partner_id: pt.id }, base))) n++; }
      if (hold && hold[0] === "fingerprint" && !x.ib_flagged) { x.ib_flagged = nowIso(); store.put("clients", x); partnerUsers().forEach(z => notify(z.id, `🚩 Possible IB abuse: a client of ${pt.code} shares sign-in IP or payout details with the partner. Commission is on hold.`, x.lead_id, "partner")); }
      return n;
    }
    // New closing trades (out, in/out, out-by) of attributed clients → commission lines. Idempotent: one line per partner, level and deal.
    function ibProcessDeals() {
      const ibClients = new Set(store.all("clients").filter(x => x.partner_id).map(x => x.id)); if (!ibClients.size) return 0;
      let n = 0;
      store.all("mt5_deals").filter(d => !d.ib_done && d.client_id && ibClients.has(d.client_id) && TRADE_ACTIONS.includes(d.action) && CLOSING_ENTRIES.includes(d.entry)).forEach(d => { n += ibDealLines(d); d.ib_done = nowIso(); store.put("mt5_deals", d); });
      return n + ibCheckCpa();
    }
    /* Daily commission run (Dec 23): every day at run_time India time (default 03:00 IST, after market close) the closed
       trades synced from MT5 since the last run become commission lines, and CPAs are checked. Staff can also run it by hand.
       Each run is recorded (last 60) so everyone can see when it happened and what it made. */
    const IST_MIN = 330;
    const runHM = () => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(ibCfg().run_time || "03:00")); return m ? [Math.min(23, +m[1]), Math.min(59, +m[2])] : [3, 0]; };
    // the latest run time that has started (ms), e.g. 03:00 IST today, or yesterday if it isn't 03:00 IST yet
    function ibSlot(t = nowMs()) { const [h, mi] = runHM(), ist = new Date(t + IST_MIN * 60000);
      let slot = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), h, mi) - IST_MIN * 60000; if (slot > t) slot -= 864e5; return slot; }
    const ibRunState = () => store.get("mt5_state", "ib_runs") || { id: "ib_runs", last_slot: null, runs: [] };
    const ibRunDue = () => ibCfg().run_mode !== "live" && ibRunState().last_slot !== new Date(ibSlot()).toISOString();
    function ibRun(u, trigger) {
      if (trigger === "manual") need(u, isPartnerships, "Only the partnerships team can run the commission calculation.");
      const t0 = Date.now(), had = new Set(store.all("commissions").map(l => l.id)), deals = store.all("mt5_deals").filter(d => !d.ib_done && d.client_id && TRADE_ACTIONS.includes(d.action) && CLOSING_ENTRIES.includes(d.entry)).length;
      ibProcessDeals(); const made = store.all("commissions").filter(l => !had.has(l.id)), all = made.length, amt = money2(sum(made.map(l => l.amount)));
      const st = ibRunState(), slot = new Date(ibSlot()).toISOString();
      const run = { at: nowIso(), trigger, by: u && u.id !== SYSTEM.id ? u.id : null, by_name: u && u.id !== SYSTEM.id ? userName(u.id) : "System", deals, lines: all, amount: amt, ms: Date.now() - t0 };
      if (trigger !== "manual") st.last_slot = slot;   // a run by hand doesn't replace the daily one
      st.runs = [run].concat(arr(st.runs)).slice(0, 60); store.put("mt5_state", st);
      if (u && u.id !== SYSTEM.id) logSecurity(u, "ib_commission_run", null, { detail: `Commission run by hand: ${deals} closed trades, ${all} lines, $${amt}` });
      return run;
    }
    function ibRunInfo(u) {
      if (u) need(u, x => isPartnerships(x) || isOps(x));
      const c = ibCfg(), st = ibRunState(), [h, mi] = runHM(), slot = ibSlot(), done = st.last_slot === new Date(slot).toISOString();
      const pending = store.all("mt5_deals").filter(d => !d.ib_done && d.client_id && TRADE_ACTIONS.includes(d.action) && CLOSING_ENTRIES.includes(d.entry) && (store.get("clients", d.client_id) || {}).partner_id).length;
      return { mode: c.run_mode === "live" ? "live" : "daily", time_ist: String(h).padStart(2, "0") + ":" + String(mi).padStart(2, "0"),
        next_at: c.run_mode === "live" ? null : new Date(done ? slot + 864e5 : slot).toISOString(), due: c.run_mode !== "live" && !done,
        last: arr(st.runs)[0] || null, runs: u ? arr(st.runs).slice(0, 30) : [], pending_trades: pending };
    }

    // A deal MT5 changed after we paid on it: its lines are reversed (never deleted)
    function ibDealChanged(d, why) {
      store.all("commissions").filter(l => l.deal_ticket === d.ticket && l.kind === "lot" && l.status !== "reversed").forEach(l => {
        try { ibReverseLine(l, why, SYSTEM); } // a line in an open payout can't be reversed by the sync: the partnerships team is told instead
        catch (e) { partnerUsers().forEach(z => notify(z.id, `⚠️ ${why} (deal #${d.ticket}), but commission line ${l.id} is in an open payout. Reject the payout or reverse the line by hand.`, null, "partner")); }
      });
    }
    function ibReverseLine(l, why, u) {
      if (l.status === "paid") { // already paid: claw back with a negative adjustment in the current month
        const pt = store.get("partners", l.partner_id); ibLine(pt, { id: newId("CA"), kind: "adjustment", level: l.level, client_id: l.client_id, amount: -l.amount, period: thisPeriod(), status: "pending", hold_reason: "", note: "Claw-back of " + l.id + ": " + why, reverses: l.id, decided_by: u ? u.id : "system" });
        return;
      }
      if (l.payout_id) { const p = store.get("payments", l.payout_id); if (p && OPEN_PAY.includes(p.status)) throw new CrmError("This line is in an open payout. Reject the payout first."); }
      Object.assign(l, { status: "reversed", reversed_reason: clean(why, 300), reversed_at: nowIso(), decided_by: u ? u.id : "system", payout_id: null }); store.put("commissions", l);
    }
    // CPA: first deposit ≥ min, KYC approved, ≥ min lots within the window → one line, held for the holdback period
    function ibCheckCpa() {
      let n = 0;
      store.all("clients").filter(x => x.partner_id).forEach(x => {
        const pt = store.get("partners", x.partner_id); if (!pt || pt.status !== "approved") return;
        const plan = store.get("ib_plans", pt.plan_id); if (!plan || !plan.cpa || !plan.cpa.enabled || !(plan.cpa.amount > 0)) return;
        const id = "CP_" + pt.id + "_" + x.id; if (store.get("commissions", id) || (x.kyc || {}).status !== "approved") return;
        const ftd = store.all("payments").filter(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed" && !p.chargeback).sort((a, b) => a.completed_at.localeCompare(b.completed_at))[0];
        if (!ftd || ftd.amount < (plan.cpa.min_deposit || 0)) return;
        const end = new Date(Date.parse(ftd.completed_at) + plan.cpa.within_days * 864e5).toISOString(), accs = new Set(store.all("accounts").filter(a => a.client_id === x.id && a.kind === "live").map(a => a.id));
        const lots = sum(store.all("mt5_deals").filter(d => accs.has(d.account_id) && TRADE_ACTIONS.includes(d.action) && CLOSING_ENTRIES.includes(d.entry) && d.time >= ftd.completed_at && d.time <= end).map(d => d.lots));
        if (lots < (plan.cpa.min_lots || 0)) return;
        const until = new Date(nowMs() + (plan.holdback_days || 0) * 864e5).toISOString();
        const own = x.id === pt.client_id;
        if (ibLine(pt, { id, kind: "cpa", level: 1, client_id: x.id, amount: money2(plan.cpa.amount), period: thisPeriod(), status: "held", hold_code: own ? "own" : "holdback", hold_reason: own ? IB_HOLD.own() : IB_HOLD.holdback(localDay(until)), hold_until: until, ftd_payment_id: ftd.id, lots: Math.round(lots * 100) / 100 })) n++;
      });
      return n;
    }
    // Daily: CPA past its holdback becomes payable if the first deposit is still there; old clicks are deleted
    function ibTick() {
      const now = nowIso(); let released = 0;
      store.all("commissions").filter(l => l.kind === "cpa" && l.status === "held" && l.hold_code === "holdback" && l.hold_until <= now).forEach(l => {
        const p = store.get("payments", l.ftd_payment_id);
        if (!p || p.status !== "completed" || p.chargeback) { ibReverseLine(l, "The first deposit was reversed", SYSTEM); return; }
        const wd = store.all("payments").some(w => w.client_id === p.client_id && w.type === "withdrawal" && (w.status === "completed" || (OPEN_PAY.includes(w.status) && debitSeen(w))) && w.created_at >= p.completed_at);
        if (wd) { l.hold_code = "withdrawal"; l.hold_reason = IB_HOLD.withdrawal(); store.put("commissions", l); partnerUsers().forEach(z => notify(z.id, `CPA ${l.id} kept on hold: the client withdrew after the first deposit. Release or reverse it in the partner's ledger.`, null, "partner")); return; }
        Object.assign(l, { status: "pending", hold_code: "", hold_reason: "", period: thisPeriod(), released_at: now }); store.put("commissions", l); released++;
      });
      const cut = new Date(nowMs() - (Number(ibCfg().click_days) || 180) * 864e5).toISOString();
      store.all("ib_clicks").filter(k => k.at < cut).forEach(k => store.remove("ib_clicks", k.id));
      return released;
    }
    // Chargeback or a deposit reversed at the bank: recorded by operations; the related CPA is reversed
    function markChargeback(u, id, reason) {
      need(u, isOps, "Only operations can record a chargeback.");
      const p = store.get("payments", id); if (!p || p.type !== "deposit" || p.status !== "completed") throw new CrmError("Choose a completed deposit.");
      const why = clean(reason, 300); if (!why) throw new CrmError("Give the reason.", 422, { reason: "Required" });
      p.chargeback = { at: nowIso(), by: u.id, reason: why }; store.put("payments", p);
      store.all("commissions").filter(l => l.kind === "cpa" && l.ftd_payment_id === p.id && l.status !== "reversed").forEach(l => ibReverseLine(l, "Chargeback: " + why, u));
      portalLog(store.get("clients", p.client_id), `Chargeback recorded on deposit ${p.reference}: ${why}`, { by: u });
      return pubPayment(p);
    }

    /* ---------- month close, holds, adjustments ---------- */
    function ibMonthReview(u, f = {}) {
      need(u, isPartnerships, "Month close is for the partnerships team.");
      const cur = thisPeriod(), period = /^\d{4}-\d{2}$/.test(f.period || "") ? f.period : cur;
      const lines = store.all("commissions").filter(l => l.period === period);
      const rows = [...groupBy(lines, l => l.partner_id)].map(([pid, list]) => { const pt = store.get("partners", pid) || {}, x = store.get("clients", pt.client_id), s2 = st => list.filter(l => l.status === st);
        return { partner_id: pid, code: pt.code, name: x ? x.first_name + " " + x.last_name : "", status: pt.status, pending: s2("pending").length, pending_amount: money2(sum(s2("pending").map(l => l.amount))), held: s2("held").length, held_amount: money2(sum(s2("held").map(l => l.amount))), approved_amount: money2(sum(s2("approved").map(l => l.amount)) + sum(s2("paid").map(l => l.amount))), reversed: s2("reversed").length, lots: Math.round(sum(list.filter(l => l.kind === "lot" && l.level === 1 && l.status !== "reversed").map(l => l.lots)) * 100) / 100 }; })
        .sort((a, b) => b.pending_amount - a.pending_amount);
      return { period, current: cur, closable: period <= cur, rows, totals: { pending: money2(sum(rows.map(r => r.pending_amount))), held: money2(sum(rows.map(r => r.held_amount))), approved: money2(sum(rows.map(r => r.approved_amount))) } };
    }
    function ibApprovePeriod(u, partnerId, period) {
      need(u, isPartnerships, "Only the partnerships manager approves commission.");
      if (!/^\d{4}-\d{2}$/.test(period || "") || period > thisPeriod()) throw new CrmError("Choose this month or an earlier one.");
      const pt = store.get("partners", partnerId); if (!pt) throw new CrmError("Partner not found.", 404);
      const lines = store.all("commissions").filter(l => l.partner_id === pt.id && l.period <= period && l.status === "pending");
      lines.forEach(l => { l.status = "approved"; l.decided_by = u.id; l.approved_at = nowIso(); store.put("commissions", l); });
      const amt = money2(sum(lines.map(l => l.amount)));
      ibAudit(pt, u, "month_approved", null, { period, lines: lines.length, amount: amt }, ""); store.put("partners", pt);
      if (lines.length) ibClientMail(pt, "tpl_ib_statement", { period, amount: "$" + amt.toLocaleString() });
      return { approved: lines.length, amount: amt };
    }
    function ibLineAction(u, id, action, reason) {
      need(u, isPartnerships, "Only the partnerships team can change commission lines.");
      const l = store.get("commissions", id); if (!l) throw new CrmError("Line not found.", 404);
      const why = clean(reason, 300); if (!why) throw new CrmError("Give a reason.", 422, { reason: "Required" });
      const pt = store.get("partners", l.partner_id), before = l.status;
      if (l.payout_id && action !== "reverse") throw new CrmError("This line is in a payout request.");
      if (action === "hold") { if (!["pending", "approved"].includes(l.status)) throw new CrmError("Only pending or approved lines can be held."); Object.assign(l, { status: "held", hold_code: "manual", hold_reason: IB_HOLD.manual(why), decided_by: u.id }); }
      else if (action === "release") { if (l.status !== "held") throw new CrmError("Only held lines can be released."); Object.assign(l, { status: "pending", hold_code: "", hold_reason: "", released_at: nowIso(), decided_by: u.id }); }
      else if (action === "reverse") { if (l.status === "reversed") throw new CrmError("Already reversed."); ibReverseLine(l, why, u); }
      else throw new CrmError("Unknown action.");
      store.put("commissions", l); ibAudit(pt, u, "line_" + action, { id: l.id, status: before }, { id: l.id, status: l.status }, why); store.put("partners", pt);
      return l;
    }
    function ibAdjust(u, partnerId, amount, reason, period) {
      need(u, isPartnerships, "Only the partnerships team can adjust commission.");
      const pt = store.get("partners", partnerId); if (!pt) throw new CrmError("Partner not found.", 404);
      const amt = money2(amount); if (!amt) throw new CrmError("Enter the amount (negative to deduct).", 422, { amount: "Required" });
      const why = clean(reason, 300); if (!why) throw new CrmError("Give a reason.", 422, { reason: "Required" });
      const l = ibLine(pt, { id: newId("CA"), kind: "adjustment", level: 1, amount: amt, period: /^\d{4}-\d{2}$/.test(period || "") ? period : thisPeriod(), status: "pending", note: why, decided_by: u.id });
      ibAudit(pt, u, "adjustment", null, { id: l.id, amount: amt, period: l.period }, why); store.put("partners", pt);
      return l;
    }

    /* ---------- payouts: payments of type ib_payout ---------- */
    const ibBalance = pt => { const ls = store.all("commissions").filter(l => l.partner_id === pt.id), s2 = f => money2(sum(ls.filter(f).map(l => l.amount)));
      return { pending: s2(l => l.status === "pending"), held: s2(l => l.status === "held"), approved: s2(l => l.status === "approved"), paid: s2(l => l.status === "paid"), available: s2(l => l.status === "approved" && !l.payout_id), in_payout: s2(l => l.status === "approved" && l.payout_id) }; };
    function portalIbPayout(c, d = {}) {
      const x = clientOf(c), pt = partnerOfClient(x.id); if (!pt || !["approved", "suspended"].includes(pt.status)) throw new CrmError("Partner account not found.", 404);
      const lines = store.all("commissions").filter(l => l.partner_id === pt.id && l.status === "approved" && !l.payout_id), amount = money2(sum(lines.map(l => l.amount))), min = Number(ibCfg().payout_min) || 50;
      if (amount < min) throw new CrmError(`You can request a payout from $${min}. Available now: $${amount}.`);
      const method = ["mt5", "bank", "usdt"].includes(d.method) ? d.method : null; if (!method) throw new CrmError("Choose how you want to be paid.", 422, { method: "Required" });
      let acc = null, details = "";
      if (method === "mt5") { acc = store.get("accounts", d.account_id); if (!acc || acc.client_id !== x.id || acc.kind !== "live" || acc.status !== "open") throw new CrmError("Choose one of your open live accounts.", 422, { account_id: "Required" }); }
      else { details = clean(d.details, 400); if (details.length < 6) throw new CrmError(method === "bank" ? "Enter your bank details (IBAN or account number, bank name)." : "Enter your USDT address and network.", 422, { details: "Required" }); }
      const p = newPayment(x, "ib_payout", { reference: "I-" + rand(6).toUpperCase(), account_id: acc ? acc.id : null, method, method_name: { mt5: "To my MT5 account", bank: "Bank transfer", usdt: "USDT" }[method], amount, payout_details: details, ib: { partner_id: pt.id, code: pt.code, lines: lines.length } });
      lines.forEach(l => { l.payout_id = p.id; store.put("commissions", l); });
      pt.payout = { method, account_id: acc ? acc.id : "", details }; ibAudit(pt, null, "payout_requested", null, { payment: p.reference, amount }, ""); store.put("partners", pt);
      opsUsers().concat(partnerUsers()).filter((z, i, a) => a.findIndex(y => y.id === z.id) === i).forEach(z => notify(z.id, `🤝 IB payout requested: $${amount} · ${pt.code} (${p.method_name})`, x.lead_id, "ops"));
      portalLog(x, `Partner payout request ${p.reference}: $${amount} (${p.method_name})`);
      return clientPayment(p);
    }
    // Called when a payout completes or is rejected
    function ibPayoutClosed(p, u) {
      if (p.type !== "ib_payout") return;
      const pt = store.get("partners", (p.ib || {}).partner_id), lines = store.all("commissions").filter(l => l.payout_id === p.id);
      if (p.status === "completed") { lines.forEach(l => { l.status = "paid"; l.paid_at = nowIso(); store.put("commissions", l); }); if (pt) { ibAudit(pt, u, "payout_paid", null, { payment: p.reference, amount: p.amount }, p.ext_reference); store.put("partners", pt); } }
      else { lines.forEach(l => { l.payout_id = null; store.put("commissions", l); }); if (pt) { ibAudit(pt, u, "payout_" + p.status, null, { payment: p.reference }, p.reject_reason); store.put("partners", pt); } }
    }

    /* ---------- the Partner section in the client area (masked: no email, phone, documents, login or balance) ---------- */
    function ibPortalSummary(x) {
      const pt = partnerOfClient(x.id), cfg = ibCfg();
      if (!pt) return { partner: null, can_apply: cfg.enabled && (x.kyc || {}).status === "approved", kyc: (x.kyc || {}).status || "none", agreement: { version: cfg.agreement_version, text: cfg.agreement_text }, doc_kinds: IB_DOC_KINDS };
      const plan = pt.plan_id ? store.get("ib_plans", pt.plan_id) : null;
      return { partner: { status: pt.status, code: pt.code, kind: pt.kind, company: pt.company ? { name: pt.company.name } : null, can_recruit: !!pt.can_recruit, reject_reason: pt.status === "rejected" ? pt.reject_reason : "", applied_at: (pt.application || {}).applied_at, approved_at: pt.approved_at,
          compliance: pt.kind === "company" ? (pt.compliance || {}).status : null, plan: plan ? { name: plan.name, rates: plan.rates, override_per_lot: plan.override_per_lot, cpa: plan.cpa, min_hold_seconds: plan.min_hold_seconds,
            by_type: groupMode(plan) ? rebateTable(pt, plan) : null, own_rates: groupMode(plan) && !!pt.group_rates && Object.keys(pt.group_rates).length > 0,
            calc: (() => { const i = ibRunInfo(); return { mode: i.mode, time_ist: i.time_ist, last_at: i.last ? i.last.at : null, next_at: i.next_at }; })(),
            not_in_plan: groupMode(plan) ? store.all("accounts").filter(a => a.kind === "live" && a.status === "open" && a.group && !planGroupFor(plan, a.group) && (store.get("clients", a.client_id) || {}).partner_id === pt.id).length : 0 } : null,
          links: pt.code ? { main: ibLink(pt), recruit: pt.can_recruit ? ibLink(pt, "", true) : "", base: ibLink(pt).replace(/\/r\/.*/, "/r/" + pt.code) } : null, agreement: pt.agreement, payout: pt.payout, docs: store.all("files").filter(z => z.partner_id === pt.id).map(z => ({ id: z.id, kind: z.kind, name: z.name, status: z.review })) },
        balance: ibBalance(pt), payout_min: Number(cfg.payout_min) || 50, agreement: { version: cfg.agreement_version, text: cfg.agreement_text }, doc_kinds: IB_DOC_KINDS };
    }
    const ibOf = c => { const x = clientOf(c), pt = partnerOfClient(x.id); if (!pt || !["approved", "suspended"].includes(pt.status)) throw new CrmError("Your partner account isn't active.", 403); return { x, pt }; };
    const rangeOf = f => { const to = /^\d{4}-\d{2}-\d{2}$/.test(f.to || "") ? f.to : localDay(nowIso()), from = /^\d{4}-\d{2}-\d{2}$/.test(f.from || "") ? f.from : to.slice(0, 8) + "01"; return { from, to, inR: iso => { const d = localDay(iso); return !!iso && d >= from && d <= to; } }; };
    const clientStage = x => { const funded = store.all("payments").some(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed"), trading = store.all("accounts").some(a => a.client_id === x.id && a.kind === "live" && a.trading_started_at); return trading ? "trading" : funded ? "funded" : (x.kyc || {}).status === "approved" ? "kyc" : "signed_up"; };
    function portalIbMe(c) { return ibPortalSummary(clientOf(c)); }
    function portalIbDashboard(c, f = {}) {
      const { pt } = ibOf(c), r = rangeOf(f), cls = store.all("clients").filter(x => x.partner_id === pt.id);
      const deps = store.all("payments").filter(p => cls.some(x => x.id === p.client_id) && p.status === "completed" && ["deposit", "withdrawal"].includes(p.type) && r.inR(p.completed_at));
      const ftds = cls.filter(x => { const f1 = store.all("payments").filter(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed").sort((a, b) => a.completed_at.localeCompare(b.completed_at))[0]; return f1 && r.inR(f1.completed_at); });
      const lines = store.all("commissions").filter(l => l.partner_id === pt.id && l.status !== "reversed"), inLines = lines.filter(l => r.inR(l.deal_time || l.created_at));
      const clicks = store.all("ib_clicks").filter(k => k.partner_id === pt.id && r.inR(k.at));
      const days = []; for (let d = new Date(r.from + "T12:00:00Z"); d.toISOString().slice(0, 10) <= r.to && days.length < 93; d = new Date(d.getTime() + 864e5)) days.push(d.toISOString().slice(0, 10));
      return { range: { from: r.from, to: r.to }, clicks: clicks.length, signups: cls.filter(x => r.inR(x.created_at)).length, kyc_approved: cls.filter(x => (x.kyc || {}).status === "approved" && r.inR(x.kyc.decided_at)).length, ftd: ftds.length,
        net_deposits: money2(sum(deps.filter(p => p.type === "deposit").map(p => p.amount)) - sum(deps.filter(p => p.type === "withdrawal").map(p => p.amount))),
        lots: Math.round(sum(inLines.filter(l => l.kind === "lot" && l.level === 1).map(l => l.lots)) * 100) / 100,
        commission: { pending: money2(sum(inLines.filter(l => ["pending", "held"].includes(l.status)).map(l => l.amount))), approved: money2(sum(inLines.filter(l => l.status === "approved").map(l => l.amount))), paid: money2(sum(inLines.filter(l => l.status === "paid").map(l => l.amount))) },
        balance: ibBalance(pt), daily: days.map(d => ({ day: d, clicks: clicks.filter(k => localDay(k.at) === d).length, signups: cls.filter(x => localDay(x.created_at) === d).length, commission: money2(sum(inLines.filter(l => localDay(l.deal_time || l.created_at) === d).map(l => l.amount))) })) };
    }
    // Masked client list: first name + last initial, country, status, account type, deposits, lots and commission in the period
    function portalIbClients(c, f = {}) {
      const { pt } = ibOf(c), r = rangeOf(f), lines = store.all("commissions").filter(l => l.partner_id === pt.id && l.level === 1 && l.status !== "reversed");
      return store.all("clients").filter(x => x.partner_id === pt.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((x, i) => {
        const my = lines.filter(l => l.client_id === x.id && r.inR(l.deal_time || l.created_at)), acc = store.all("accounts").filter(a => a.client_id === x.id && a.kind === "live" && a.status === "open");
        return { n: i + 1, name: maskName(x), country: x.country, status: clientStage(x), signed_up: localDay(x.created_at), account_type: [...new Set(acc.map(a => a.type_name))].join(", "),
          deposits: money2(sum(store.all("payments").filter(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed").map(p => p.amount))), lots: Math.round(sum(my.filter(l => l.kind === "lot").map(l => l.lots)) * 100) / 100, commission: money2(sum(my.map(l => l.amount))) };
      });
    }
    function portalIbSubs(c, f = {}) {
      const { pt } = ibOf(c), r = rangeOf(f);
      return store.all("partners").filter(z => z.parent_id === pt.id).map(z => { const ls = store.all("commissions").filter(l => l.status !== "reversed" && r.inR(l.deal_time || l.created_at));
        return { code: z.code, status: z.status, clients: store.all("clients").filter(x => x.partner_id === z.id).length, lots: Math.round(sum(ls.filter(l => l.partner_id === z.id && l.kind === "lot" && l.level === 1).map(l => l.lots)) * 100) / 100, override: money2(sum(ls.filter(l => l.partner_id === pt.id && l.level === 2 && l.via_partner_id === z.id).map(l => l.amount))) }; });
    }
    // Monthly statement grouped by client (masked) and symbol group; held lines with the reason in plain words
    function portalIbCommissions(c, f = {}) {
      const { pt } = ibOf(c), period = /^\d{4}-\d{2}$/.test(f.period || "") ? f.period : thisPeriod();
      const lines = store.all("commissions").filter(l => l.partner_id === pt.id && l.period === period), names = new Map();
      const who = id => { if (!id) return "Adjustment"; if (!names.has(id)) names.set(id, maskName(store.get("clients", id))); return names.get(id); };
      const groups = [...groupBy(lines.filter(l => l.status !== "reversed"), l => (l.client_id || "") + "|" + (l.kind === "lot" ? l.symbol_group : l.kind) + "|" + l.level + "|" + l.status)].map(([k, ls]) => { const [cid, grp, level, status] = k.split("|");
        return { client: who(cid), group: grp, level: Number(level), status, lines: ls.length, lots: Math.round(sum(ls.map(l => l.lots || 0)) * 100) / 100, amount: money2(sum(ls.map(l => l.amount))), reason: status === "held" ? [...new Set(ls.map(l => l.hold_reason))].join("; ") : "" }; })
        .sort((a, b) => a.client.localeCompare(b.client) || a.group.localeCompare(b.group));
      const periods = [...new Set(store.all("commissions").filter(l => l.partner_id === pt.id).map(l => l.period).concat([thisPeriod()]))].sort().reverse();
      return { period, periods, rows: groups, totals: { pending: money2(sum(lines.filter(l => l.status === "pending").map(l => l.amount))), held: money2(sum(lines.filter(l => l.status === "held").map(l => l.amount))), approved: money2(sum(lines.filter(l => l.status === "approved").map(l => l.amount))), paid: money2(sum(lines.filter(l => l.status === "paid").map(l => l.amount))), reversed: lines.filter(l => l.status === "reversed").length } };
    }
    function portalIbPayouts(c) { const { x } = ibOf(c); return store.all("payments").filter(p => p.client_id === x.id && p.type === "ib_payout").sort((a, b) => b.created_at.localeCompare(a.created_at)).map(clientPayment); }
    function portalIbMaterials(c) { ibOf(c); return store.all("files").filter(z => z.kind === "ib_material").sort((a, b) => b.created_at.localeCompare(a.created_at)).map(z => ({ id: z.id, name: z.name, type: z.type, size: z.size, note: z.note || "", created_at: z.created_at })); }
    function portalIbMaterialFile(c, id) { ibOf(c); const z = store.get("files", id); if (!z || z.kind !== "ib_material") throw new CrmError("File not found.", 404); return { name: z.name, type: z.type, data: z.data }; }
    function uploadIbMaterial(u, f = {}) {
      need(u, isPartnerships, "Only the partnerships team uploads materials.");
      const data = String(f.data || ""); if (!/^data:(image\/(png|jpe?g|webp|gif)|application\/pdf);base64,/.test(data)) throw new CrmError("Upload a PNG, JPG, WebP, GIF or PDF."); if (data.length > 6.5e6) throw new CrmError("Keep it under 4 MB.");
      const rec = { id: newId("F"), kind: "ib_material", name: clean(f.name, 120) || "banner", note: clean(f.note, 200), type: data.slice(5, data.indexOf(";")), size: Math.round(data.length * 0.75), data, created_by: u.id, created_at: nowIso() };
      store.put("files", rec); const o = Object.assign({}, rec); delete o.data; return o;
    }
    function listIbMaterials(u) { need(u, isPartnerships); return store.all("files").filter(z => z.kind === "ib_material").map(z => { const o = Object.assign({}, z); delete o.data; return o; }); }
    function deleteIbMaterial(u, id) { need(u, isPartnerships); const z = store.get("files", id); if (!z || z.kind !== "ib_material") throw new CrmError("Not found.", 404); store.remove("files", id); return { ok: true }; }

    /* ---------- partner profile and reports for staff ---------- */
    function getPartner(u, id) {
      need(u, x => isPartnerships(x) || isKyc(x), "Partner profiles are for the partnerships team.");
      const pt = store.get("partners", id); if (!pt) throw new CrmError("Partner not found.", 404);
      const full = mayPartners(u), subs = store.all("partners").filter(z => z.parent_id === pt.id);
      const cls = store.all("clients").filter(x => x.partner_id === pt.id).map(x => Object.assign(clientRow(x), { stage_ib: clientStage(x), partner_locked_at: x.partner_locked_at || null, flagged: !!x.ib_flagged }));
      const lines = full ? store.all("commissions").filter(l => l.partner_id === pt.id).sort((a, b) => String(b.deal_time || b.created_at).localeCompare(String(a.deal_time || a.created_at))).slice(0, 2000).map(l => Object.assign({}, l, { client_name: l.client_id ? (store.get("clients", l.client_id) || {}).first_name + " " + ((store.get("clients", l.client_id) || {}).last_name || "") : "", decided_by_name: l.decided_by ? userName(l.decided_by) : "" })) : [];
      return { partner: partnerRow(pt), notes: pt.notes || "", agreement: pt.agreement, payout: pt.payout, referred_by: pt.referred_by_partner ? (store.get("partners", pt.referred_by_partner) || {}).code : "",
        tree: { master: pt.parent_id ? partnerRow(store.get("partners", pt.parent_id)) : null, subs: subs.map(partnerRow) }, clients: cls, lines, balance: ibBalance(pt),
        payouts: full ? store.all("payments").filter(p => p.type === "ib_payout" && (p.ib || {}).partner_id === pt.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(pubPayment) : [],
        docs: store.all("files").filter(z => z.partner_id === pt.id).map(z => ({ id: z.id, kind: z.kind, name: z.name, type: z.type, review: z.review, created_at: z.created_at })),
        audit: full ? arr(pt.audit).slice().reverse().map(a => Object.assign({}, a, { by_name: a.by === "system" ? "System" : userName(a.by) })) : [], links: pt.code ? { main: ibLink(pt), recruit: pt.can_recruit ? ibLink(pt, "", true) : "" } : null, can_edit: full, can_money: isPartnerships(u), can_review_docs: isKyc(u),
        rebates: (() => { const plan = store.get("ib_plans", pt.plan_id); if (!groupMode(plan)) return null; const par = pt.parent_id ? store.get("partners", pt.parent_id) : null, pp = par && store.get("ib_plans", par.plan_id), sub = par && groupMode(pp);
          return { plan: plan.name, own: pt.group_rates || {}, groups: planGroups(plan).map(e => { const g = groupByName(e.group), cap = groupCap(g), lim = {};
            SYMBOL_GROUPS.forEach(sg => { lim[sg] = sub ? (planGroupFor(pp, e.group) ? money2(Math.max(0, (rateG(par, pp, e.group, sg) || 0) - overrideG(pp, e.group, sg))) : 0) : cap; });
            return { group: e.group, type_name: (portalCfg().account_types.find(t => t.id === (g && g.type)) || {}).name || (g ? g.label : ""), cap, plan_rates: e.rates || {}, limit: lim }; }),
            master: sub ? { code: par.code, plan: pp.name } : null }; })() };
    }
    // Per IB: clicks → sign-ups → FTD, net deposits, lots, commission, % of net deposits, cost per FTD, top symbols
    function ibReport(u, f = {}) {
      need(u, isPartnerships, "The IB report is for the partnerships team.");
      const r = rangeOf(f);
      const rows = store.all("partners").filter(p => p.status === "approved" || p.status === "suspended").map(pt => {
        const cls = store.all("clients").filter(x => x.partner_id === pt.id), ids = new Set(cls.map(x => x.id));
        const pays = store.all("payments").filter(p => ids.has(p.client_id) && p.status === "completed" && r.inR(p.completed_at));
        const dep = sum(pays.filter(p => p.type === "deposit").map(p => p.amount)), wd = sum(pays.filter(p => p.type === "withdrawal").map(p => p.amount));
        const ftd = cls.filter(x => { const f1 = store.all("payments").filter(p => p.client_id === x.id && p.type === "deposit" && p.status === "completed").sort((a, b) => a.completed_at.localeCompare(b.completed_at))[0]; return f1 && r.inR(f1.completed_at); }).length;
        const lines = store.all("commissions").filter(l => l.partner_id === pt.id && l.status !== "reversed" && r.inR(l.deal_time || l.created_at)), comm = money2(sum(lines.map(l => l.amount)));
        const paid = money2(sum(store.all("payments").filter(p => p.type === "ib_payout" && (p.ib || {}).partner_id === pt.id && p.status === "completed" && r.inR(p.completed_at)).map(p => p.amount)));
        const top = [...groupBy(lines.filter(l => l.kind === "lot" && l.level === 1), l => l.symbol)].map(([s1, ls]) => ({ symbol: s1, lots: Math.round(sum(ls.map(l => l.lots)) * 100) / 100 })).sort((a, b) => b.lots - a.lots).slice(0, 3);
        const clicks = store.all("ib_clicks").filter(k => k.partner_id === pt.id && r.inR(k.at)).length, signups = cls.filter(x => r.inR(x.created_at)).length, net = money2(dep - wd);
        return { id: pt.id, code: pt.code, name: partnerRow(pt).name, status: pt.status, master: pt.parent_id ? (store.get("partners", pt.parent_id) || {}).code : "", clicks, signups, signup_rate: clicks ? pct(signups, clicks) : null, ftd, ftd_rate: signups ? pct(ftd, signups) : null,
          deposits: money2(dep), withdrawals: money2(wd), net, lots: Math.round(sum(lines.filter(l => l.kind === "lot" && l.level === 1).map(l => l.lots)) * 100) / 100, commission: comm, paid,
          commission_pct: net > 0 ? pct(comm, net) : null, cost_per_ftd: ftd ? money2(comm / ftd) : null, top_symbols: top };
      }).sort((a, b) => b.commission - a.commission);
      return { range: { from: r.from, to: r.to }, rows, totals: { clicks: sum(rows.map(x => x.clicks)), signups: sum(rows.map(x => x.signups)), ftd: sum(rows.map(x => x.ftd)), net: money2(sum(rows.map(x => x.net))), commission: money2(sum(rows.map(x => x.commission))), paid: money2(sum(rows.map(x => x.paid))) } };
    }
    // Programme settings (agreement, payout minimum, symbol groups): the partnerships team, not only admins
    function ibSettings(u) { need(u, x => isPartnerships(x) || isOps(x)); return ibCfg(); }
    function saveIbSettings(u, q = {}) {
      need(u, isPartnerships, "Only the partnerships team can change the partner programme.");
      if (q.run_mode !== undefined && !["daily", "live"].includes(q.run_mode)) throw new CrmError("Choose when commission is calculated.", 422);
      if (q.run_time !== undefined && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(q.run_time))) throw new CrmError("Enter the time as HH:MM (India time).", 422);
      const before = ibCfg(); saveSettings(SYSTEM, { ib: q }); const after = ibCfg();
      const changed = ["enabled", "payout_min", "click_days", "agreement_version", "run_mode", "run_time"].filter(k => before[k] !== after[k]).concat(before.agreement_text !== after.agreement_text ? ["agreement text"] : [], JSON.stringify(before.symbol_groups) !== JSON.stringify(after.symbol_groups) ? ["symbol groups"] : []);
      if (changed.length) logSecurity(u, "ib_settings_changed", null, { detail: "Partner programme settings changed: " + changed.join(", ") + (before.agreement_version !== after.agreement_version ? ` (agreement ${before.agreement_version} → ${after.agreement_version})` : "") });
      return after;
    }
    // Business overview card
    function ibSummary(s) {
      const { inR } = s, active = store.all("partners").filter(p => p.status === "approved").length;
      const ibClientIds = new Set(store.all("clients").filter(x => x.partner_id).map(x => x.id));
      const ftd = store.all("deposits").filter(d => d.status === "verified" && inR(d.deposited_at) && (store.get("leads", d.lead_id) || {}).ib_client).length;
      const deps = store.all("payments").filter(p => p.type === "deposit" && p.status === "completed" && inR(p.completed_at)), ibDep = sum(deps.filter(p => ibClientIds.has(p.client_id)).map(p => p.amount)), allDep = sum(deps.map(p => p.amount));
      const due = money2(sum(store.all("commissions").filter(l => ["pending", "approved"].includes(l.status)).map(l => l.amount)));
      return { active, ftd, deposit_share: allDep ? pct(ibDep, allDep) : 0, ib_deposits: money2(ibDep), commission_due: due };
    }

    Object.assign(REPORTS, {
      // Whole-business view: acquisition → onboarding → funding → trading → retention, plus queues
      business(u, s) { return withFacts(() => businessReport(u, s)); },
      // Payment performance: attempts → paid → credited, per method, with failure reasons and recovery
      payments(u, s) { need(u, x => isMgr(x) || isOps(x) || x.role === "marketing_manager", "That report is for managers and operations."); return paymentsReport(s); },
    });

    // What happened to one deposit attempt
    function depositOutcome(p) {
      const g = p.gateway;
      if (p.status === "completed") return "credited";
      if (["paid", "approved", "first_approved"].includes(p.status)) return "received";
      if (p.status === "rejected") return "rejected";
      if (p.status === "pending") return g && g.review ? "review" : g && g.status === "creating" ? "error" : "open";
      if (p.status === "cancelled") {
        if (g && g.status === "error") return "error";
        if (g && g.status === "failed") return "declined";
        if (p.cancelled_by === "client") return "cancelled";
        if (g && (g.status === "expired" || g.returned === "cancel")) return "abandoned";
        return g ? "abandoned" : "cancelled";
      }
      return "open";
    }
    const OUTCOMES_PAY = [
      ["credited", "Credited"], ["received", "Received, not yet credited"], ["open", "In progress"], ["review", "Needs a decision"],
      ["declined", "Declined by the bank / card"], ["abandoned", "Not paid (left or timed out)"], ["cancelled", "Cancelled by the client"], ["error", "Provider error"], ["rejected", "Rejected by operations"],
    ];
    function failReason(p, o) {
      const g = p.gateway || {};
      if (o === "declined") { const e = arr(g.events).slice().reverse().find(z => z.state === "failed"); const n = (e && e.note) || ""; return n ? "Declined: " + n.replace(/\.$/, "").slice(0, 60) : "Declined (no reason given)"; }
      if (o === "abandoned") return g.returned === "cancel" ? "Left the payment page" : g.provider === "b2binpay" ? "Crypto not sent in time" : g.provider ? "Payment page timed out" : "Not paid";
      if (o === "cancelled") return "Cancelled by the client";
      if (o === "error") return "Payment provider unavailable";
      if (o === "rejected") return "Rejected: " + (clean(p.reject_reason, 60) || "no reason");
      return "";
    }
    function paymentsReport(s) {
      const { f, inR } = s;
      const agentOk = p => !f.agent || (() => { const l = store.get("leads", p.lead_id); return l && l.owner_id === f.agent; })();
      const all = store.all("payments").filter(p => p.type === "deposit" && inR(p.created_at) && agentOk(p));
      const methods = portalCfg().methods, mName = id => (methods.find(m => m.id === id) || {}).name || id;
      const rows = all.map(p => { const o = depositOutcome(p), g = p.gateway; const paidEv = g && arr(g.events).find(e => e.state === "paid");
        return { p, o, ok: o === "credited" || o === "received", closed: !["open", "review"].includes(o), provider: g ? g.provider : "manual",
          pay_min: paidEv ? (Date.parse(paidEv.at) - Date.parse(p.created_at)) / 60e3 : null,
          credit_h: p.status === "completed" && p.completed_at ? (Date.parse(p.completed_at) - Date.parse(paidEv ? paidEv.at : p.created_at)) / 36e5 : null }; });
      const stats = list => { const closed = list.filter(r => r.closed), ok = list.filter(r => r.ok), cred = list.filter(r => r.o === "credited");
        const by = Object.fromEntries(OUTCOMES_PAY.map(([k]) => [k, list.filter(r => r.o === k).length]));
        const pm = list.map(r => r.pay_min).filter(v => v != null), ch = list.map(r => r.credit_h).filter(v => v != null);
        return { attempts: list.length, clients: new Set(list.map(r => r.p.client_id)).size, ok: ok.length, ok_amount: money2(sum(ok.map(r => Number(r.p.gateway && r.p.gateway.paid) || r.p.amount))), credited: cred.length, credited_amount: money2(sum(cred.map(r => r.p.amount))),
          tried_amount: money2(sum(list.map(r => r.p.amount))), lost_amount: money2(sum(list.filter(r => r.closed && !r.ok).map(r => r.p.amount))), by,
          success_rate: closed.length ? pct(closed.filter(r => r.ok).length, closed.length) : null,
          client_success: list.length ? pct(new Set(ok.map(r => r.p.client_id)).size, new Set(list.map(r => r.p.client_id)).size) : null,
          avg_ticket: ok.length ? money2(sum(ok.map(r => r.p.amount)) / ok.length) : null,
          median_pay_min: pm.length ? Math.round(median(pm)) : null, median_credit_h: ch.length ? Math.round(median(ch) * 10) / 10 : null };
      };
      const total = stats(rows);
      const by_method = [...groupBy(rows, r => r.p.method)].map(([id, list]) => Object.assign({ id, name: mName(id), provider: list.slice().sort((x, y) => y.p.created_at.localeCompare(x.p.created_at))[0].provider, providers: [...new Set(list.map(r => r.provider))] }, stats(list))).sort((a, b) => b.attempts - a.attempts);
      const by_provider = [...groupBy(rows, r => r.provider)].map(([id, list]) => Object.assign({ id, name: { manual: "Manual (operations)", b2binpay: "B2BINPAY", cyrafa: "CyrafaPay" }[id] || id }, stats(list))).sort((a, b) => b.attempts - a.attempts);
      const first = stats(rows.filter(r => r.p.first_deposit)), repeat = stats(rows.filter(r => !r.p.first_deposit));
      // Funnel by client: opened the deposit page → started a deposit → money received → credited
      const viewers = new Set(store.all("clients").filter(x => arr(x.deposit_views).some(inR) && (!f.agent || (() => { const l = leadOfClient(x); return l && l.owner_id === f.agent; })())).map(x => x.id));
      const starters = new Set(rows.map(r => r.p.client_id)); starters.forEach(id => viewers.add(id));
      const payers = new Set(rows.filter(r => r.ok).map(r => r.p.client_id)), creditedC = new Set(rows.filter(r => r.o === "credited").map(r => r.p.client_id));
      const funnel = [["Opened the deposit page", viewers.size], ["Started a deposit", starters.size], ["Money received", payers.size], ["Credited to MT5", creditedC.size]].map(([label, n]) => ({ label, n, of_total: pct(n, viewers.size) }));
      // Recovery: clients with a failed attempt, did they succeed later (any method)?
      const failedC = groupBy(rows.filter(r => r.closed && !r.ok), r => r.p.client_id);
      let recovered = 0, recovered_amount = 0, switched = 0, lostC = 0, lost_amount = 0;
      failedC.forEach((fails, cid) => { const firstFail = fails.map(r => r.p.created_at).sort()[0]; const later = rows.filter(r => r.p.client_id === cid && r.ok && r.p.created_at > firstFail);
        if (later.length) { recovered++; recovered_amount += sum(later.map(r => r.p.amount)); if (later.some(r => r.p.method !== fails[0].p.method)) switched++; } else { lostC++; lost_amount += Math.max(...fails.map(r => r.p.amount)); } });
      const recovery = { failed_clients: failedC.size, recovered, recovered_amount: money2(recovered_amount), switched_method: switched, lost_clients: lostC, lost_amount: money2(lost_amount), recovery_rate: failedC.size ? pct(recovered, failedC.size) : null };
      // Why attempts fail
      const reasons = [...groupBy(rows.filter(r => r.closed && !r.ok), r => r.p.method + "|" + failReason(r.p, r.o))].map(([k, list]) => ({ method: mName(k.split("|")[0]), reason: k.split("|").slice(1).join("|"), n: list.length, amount: money2(sum(list.map(r => r.p.amount))) })).sort((a, b) => b.n - a.n).slice(0, 12);
      // Daily trend
      const dayList = days(f).slice(-120), byDay = groupBy(rows, r => localDay(r.p.created_at));
      const trend = dayList.map(d => { const l = byDay.get(d) || [], c = l.filter(r => r.closed); return { day: d, attempts: l.length, ok: l.filter(r => r.ok).length, failed: c.filter(r => !r.ok).length, success_rate: c.length ? pct(c.filter(r => r.ok).length, c.length) : null }; });
      // Right now (not limited to the period)
      const nowP = store.all("payments").filter(p => p.type === "deposit" && agentOk(p)), age = p => (nowMs() - Date.parse(p.created_at)) / 36e5;
      const waitingCredit = nowP.filter(p => ["paid", "approved", "first_approved"].includes(p.status) || (p.status === "pending" && !p.gateway));
      const now = { to_credit: waitingCredit.length, to_credit_amount: money2(sum(waitingCredit.map(p => p.amount))), oldest_h: waitingCredit.length ? Math.round(Math.max(...waitingCredit.map(age)) * 10) / 10 : null,
        review: nowP.filter(p => p.status === "pending" && p.gateway && p.gateway.review).length, awaiting_client: nowP.filter(p => p.status === "pending" && p.gateway && !p.gateway.review).length };
      // Withdrawals (manual): speed and outcome
      const wds = store.all("payments").filter(p => p.type === "withdrawal" && inR(p.created_at) && agentOk(p)), wPaid = wds.filter(p => p.status === "completed");
      const wdT = wPaid.map(p => (Date.parse(p.completed_at) - Date.parse(p.created_at)) / 36e5);
      const withdrawals = { requests: wds.length, paid: wPaid.length, paid_amount: money2(sum(wPaid.map(p => p.amount))), rejected: wds.filter(p => p.status === "rejected").length, cancelled: wds.filter(p => p.status === "cancelled").length, open: wds.filter(p => OPEN_PAY.includes(p.status)).length, median_h: wdT.length ? Math.round(median(wdT) * 10) / 10 : null, within_24h: wdT.length ? pct(wdT.filter(h => h <= 24).length, wdT.length) : null };
      return { range: f, outcomes: OUTCOMES_PAY.map(([id, label]) => ({ id, label })), total, by_method, by_provider, first, repeat, funnel, recovery, reasons, trend, now, withdrawals };
    }
    function businessReport(u, s) {
      {
        const { inR, cohort, f } = s, today = localDay(nowIso());
        const cl = store.all("clients").filter(x => { const l = leadOfClient(x); return !l || s.leadIds.has(l.id); });
        const pays = store.all("payments").filter(p => p.status === "completed" && (!f.agent || (() => { const l = store.get("leads", p.lead_id); return l && l.owner_id === f.agent; })()));
        const depsR = pays.filter(p => p.type === "deposit" && inR(p.completed_at)), wdR = pays.filter(p => p.type === "withdrawal" && inR(p.completed_at));
        const ftdR = store.all("deposits").filter(d => d.status === "verified" && s.leadIds.has(d.lead_id) && inR(d.deposited_at));
        const facts = new Map(s.leads.map(l => [l.id, clientFacts(l)])), lcOf = l => lifecycleOf(l, facts.get(l.id));
        const kpi = {
          leads: cohort.length, registrations: cl.filter(x => inR(x.created_at)).length, kyc_approved: cl.filter(x => x.kyc && x.kyc.status === "approved" && inR(x.kyc.decided_at)).length,
          accounts_opened: store.all("accounts").filter(a => a.kind === "live" && a.opened_at && inR(a.opened_at) && cl.some(x => x.id === a.client_id)).length,
          ftd: ftdR.length, ftd_amount: sum(ftdR.map(d => d.amount)), deposits: depsR.length, deposit_amount: sum(depsR.map(p => p.amount)), withdrawals: wdR.length, withdrawal_amount: sum(wdR.map(p => p.amount)),
          redeposits: depsR.filter(p => !p.first_deposit).length, redeposit_amount: sum(depsR.filter(p => !p.first_deposit).map(p => p.amount)),
          active_traders: s.leads.filter(l => lcOf(l) === "trading").length, conversion: pct(cohort.filter(l => l.reached && l.reached.funded).length, cohort.length),
        };
        kpi.net = kpi.deposit_amount - kpi.withdrawal_amount;
        const reachedC = k => cohort.filter(l => l.reached && l.reached[k]).length;
        const regC = cohort.filter(l => l.client_id), clientOfL = l => store.get("clients", l.client_id) || {};
        // Each lead counts at every step up to the furthest one it reached, so the journey never goes up (leads sold before the client area skip its steps)
        const rankOf = l => { const x = l.client_id && store.get("clients", l.client_id), k = x ? (x.kyc || {}).status : "", fx = facts.get(l.id), r = l.reached || {}; let n = 0;
          if (l.first_connected_at) n = 1; if (x) n = 2; if (x && x.email_verified_at) n = 3; if ((x && ["pending", "approved", "rejected", "resubmit"].includes(k)) || r.kyc) n = 4; if (k === "approved" || r.kyc) n = 5;
          if (r.registered || fx.live.some(a => a.opened_at)) n = 6; if (r.funded || fx.deps.length) n = 7; if (fx.tradingStarted) n = 8; if (fx.deps.length > 1) n = 9; return n; };
        const ranks = cohort.map(rankOf);
        const steps = ["Leads", "Spoke to client", "Signed up", "Email confirmed", "Documents submitted", "KYC approved", "Trading account opened", "First deposit (FTD)", "Started trading", "Deposited again"].map((label, i) => { const n = ranks.filter(r => r >= i).length; return { label, n, of_total: pct(n, cohort.length) }; });
        // daily trend
        const days = []; for (let d = new Date(f.from + "T12:00:00Z"); localDay(d.toISOString()) <= f.to && days.length < 120; d = new Date(d.getTime() + 864e5)) days.push(d.toISOString().slice(0, 10));
        const byDay = (list, key) => { const m = {}; list.forEach(x => { const k = localDay(key(x)); m[k] = (m[k] || 0) + 1; }); return m; };
        const amtByDay = (list, key) => { const m = {}; list.forEach(x => { const k = localDay(key(x)); m[k] = (m[k] || 0) + (Number(x.amount) || 0); }); return m; };
        const tl = byDay(cohort, l => l.created_at), tr = byDay(cl.filter(x => inR(x.created_at)), x => x.created_at), tf = byDay(ftdR, d => d.deposited_at), td = amtByDay(depsR, p => p.completed_at), tw = amtByDay(wdR, p => p.completed_at);
        const trend = days.map(d => ({ day: d, leads: tl[d] || 0, registrations: tr[d] || 0, ftd: tf[d] || 0, deposits: td[d] || 0, withdrawals: tw[d] || 0, net: (td[d] || 0) - (tw[d] || 0) }));
        // lifecycle of the whole book (not only the period)
        const book = Object.fromEntries(LIFECYCLE.map(x => [x.id, 0])); s.leads.forEach(l => { book[lcOf(l)]++; });
        const segs = Object.fromEntries(SEGMENTS.map(x => [x.id, 0])); s.leads.forEach(l => segmentOf(l, lcOf(l), facts.get(l.id)).forEach(k => segs[k]++));
        // by source
        const srcMap = new Map();
        cohort.forEach(l => { const k = l.utm_source || "direct"; const r = srcMap.get(k) || { k, leads: 0, registered: 0, ftd: 0, ftd_amount: 0, deposits: 0 }; r.leads++; if (l.client_id) r.registered++; if (l.reached && l.reached.funded) { r.ftd++; r.ftd_amount += Number(l.deposit_amount) || 0; } r.deposits += sum(facts.get(l.id).deps.map(p => p.amount)); srcMap.set(k, r); });
        const sources = [...srcMap.values()].map(r => Object.assign(r, { conversion: pct(r.ftd, r.leads) })).sort((a, b) => b.leads - a.leads);
        const ibLead = d => !!(store.get("leads", d.lead_id) || {}).ib_client;
        kpi.ib_ftd = ftdR.filter(ibLead).length;
        const agents = store.all("users").filter(x => isSalesRole(x.role) && x.active !== false && (!f.agent || x.id === f.agent)).map(x => { const own = cohort.filter(l => l.owner_id === x.id), ftd = ftdR.filter(d => d.owner_id === x.id && !ibLead(d)); return { name: x.name, leads: own.length, ftd: ftd.length, ftd_amount: sum(ftd.map(d => d.amount)), conversion: pct(own.filter(l => l.reached && l.reached.funded).length, own.length) }; }).filter(r => r.leads || r.ftd).sort((a, b) => b.ftd_amount - a.ftd_amount).slice(0, 10);
        const openP = OPEN_PAY, allPays = store.all("payments");
        const queues = { kyc: store.all("clients").filter(x => (x.kyc || {}).status === "pending").length, accounts: store.all("accounts").filter(a => ["requested", "creating"].includes(a.status)).length, deposits: allPays.filter(p => p.type === "deposit" && openP.includes(p.status)).length, withdrawals: allPays.filter(p => p.type === "withdrawal" && openP.includes(p.status)).length, withdrawal_amount: sum(allPays.filter(p => p.type === "withdrawal" && openP.includes(p.status)).map(p => p.amount)), ftd_verify: store.all("deposits").filter(d => d.status === "pending").length,
          new_waiting: s.leads.filter(l => l.stage === "new" && !l.attempts && nowMs() - Date.parse(l.created_at) > (settings().sla_minutes || 15) * 60000).length, overdue_tasks: store.all("tasks").filter(t => !t.done_at && t.due_at < nowIso() && s.leadIds.has(t.lead_id)).length, unassigned: s.leads.filter(l => !l.owner_id && OPEN.has(l.stage)).length };
        const liveAcc = store.all("accounts").filter(a => a.kind === "live" && a.status === "open");
        const base = { clients: store.size("clients"), funded_clients: new Set(allPays.filter(p => p.type === "deposit" && p.status === "completed").map(p => p.client_id)).size + s.leads.filter(l => l.stage === "funded" && !l.client_id).length, live_accounts: liveAcc.length, balance: sum(liveAcc.map(a => Number(a.balance) || 0)), equity: sum(liveAcc.map(a => Number(a.equity == null ? a.balance : a.equity) || 0)),
          deposits_all: sum(allPays.filter(p => p.type === "deposit" && p.status === "completed").map(p => p.amount)), withdrawals_all: sum(allPays.filter(p => p.type === "withdrawal" && p.status === "completed").map(p => p.amount)), today_leads: s.leads.filter(l => localDay(l.created_at) === today).length };
        return { range: f, kpi, ib: ibSummary(s), steps, trend, book: LIFECYCLE.map(x => ({ id: x.id, label: x.label, group: x.group, n: book[x.id] })), segments: SEGMENTS.map(x => ({ id: x.id, label: x.label, n: segs[x.id] })), sources, agents, queues, base };
      }
    }

    /* ---------- meta / seed ---------- */
    /* ---------- Client chat (Dec 24): signed-in clients only. The AI answers first (when switched on and a key is set),
       a person takes over: the client's own sales owner first, then the support team. Hours are India time (IST). ---------- */
    const CHAT_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    const CHAT_DAY_NAMES = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
    const CHAT_DEFAULT = {
      enabled: false, route: "owner_first", owner_minutes: 3, team: [], alert_sound: true, email_on_reply: true,
      days: { mon: { open: true, from: "10:00", to: "19:00" }, tue: { open: true, from: "10:00", to: "19:00" }, wed: { open: true, from: "10:00", to: "19:00" }, thu: { open: true, from: "10:00", to: "19:00" }, fri: { open: true, from: "10:00", to: "19:00" }, sat: { open: false, from: "10:00", to: "19:00" }, sun: { open: false, from: "10:00", to: "19:00" } },
      holidays: [],
      welcome: "Hi {first_name}! I can check your deposits, withdrawals, KYC and accounts, or connect you to our team. How can I help?",
      offline_msg: "Our team is offline now. {owner_name} will reply from {next_open} IST. We will email you and let you know here.",
      ai: { enabled: true, provider: "gemini", model_gemini: "gemini-3.5-flash-lite", model_claude: "claude-haiku-5-5", langs: ["en", "hi", "hinglish"], may: { deposits: true, withdrawals: true, kyc: true, accounts: true, bonuses: true, ib: true }, handover: { asks: true, complaint: true, unsure: true, money: true },
        knowledge: "UPI payouts are sent 10 AM to 7 PM IST, Monday to Friday.\nThe joining bonus is removed in full at the first withdrawal.\nIB commission is worked out every day at 3 AM IST.\nMinimum IB payout: $50." },
    };
    function chatCfg() { const c = settings().chat || {}, d = clone(CHAT_DEFAULT); return Object.assign(d, c, { days: Object.assign(d.days, c.days || {}), ai: Object.assign(d.ai, c.ai || {}, { may: Object.assign(d.ai.may, (c.ai || {}).may || {}), handover: Object.assign(d.ai.handover, (c.ai || {}).handover || {}) }) }); }
    const IST = 330, HM = /^([01]\d|2[0-3]):[0-5]\d$/;
    const istParts = ms => { const d = new Date(ms + IST * 60000); return { day: CHAT_DAYS[d.getUTCDay()], date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
    const hmMin = s => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
    // Is the team in? And when does it next open (ms), looking up to 3 weeks ahead
    function chatHours(t = nowMs()) {
      const cfg = chatCfg(), open = p => { const d = cfg.days[p.day]; return d && d.open && !cfg.holidays.includes(p.date) && p.min >= hmMin(d.from) && p.min < hmMin(d.to); };
      const now = istParts(t); if (open(now)) return { open: true, next_open_at: null };
      const start = t - now.min * 60000; // IST midnight of today, as a UTC ms
      for (let i = 0; i < 22; i++) {
        const dayMs = start + i * 864e5, p = istParts(dayMs + 60000), d = cfg.days[p.day];
        if (!d || !d.open || cfg.holidays.includes(p.date)) continue;
        const at = dayMs + hmMin(d.from) * 60000; if (at > t) return { open: false, next_open_at: new Date(at).toISOString(), next_open_label: CHAT_DAY_NAMES[p.day] + " " + istLabel(at) };
      }
      return { open: false, next_open_at: null, next_open_label: "the next working day" };
    }
    const istLabel = ms => { const d = new Date(ms + IST * 60000); let h = d.getUTCHours(); const m = d.getUTCMinutes(), ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; return h + ":" + String(m).padStart(2, "0") + " " + ap; };
    const staffOnline = uid => { const usr = store.get("users", uid); if (!usr || usr.active === false) return false; const a = store.get("attendance", attKey(uid)); return !!a && nowMs() - Date.parse(a.last_at) < 5 * 60000 && !arr(a.breaks).some(b => !b.end); };
    const chatTeam = () => arr(chatCfg().team).filter(id => { const x = store.get("users", id); return x && x.active !== false; });
    const isChatStaff = u => isAdmin(u) || isMgr(u) || isOps(u) || chatTeam().includes(u.id);
    // Which chats a staff member sees: admins, sales managers and operations see all; the support team sees the queue and their own;
    // a sales agent sees the chats of their own clients
    const canSeeChat = (u, ch) => isAdmin(u) || isMgr(u) || isOps(u) || ch.assigned_to === u.id || ch.owner_id === u.id || (chatTeam().includes(u.id) && ch.routed === "queue");
    const chatMsgs = id => store.all("chat_messages").filter(m => m.chat_id === id).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    const fillChat = (t, x, extra = {}) => String(t || "").replace(/\{(\w+)\}/g, (m, k) => k === "first_name" ? (x.first_name || "") : extra[k] != null ? extra[k] : m);
    function chatAdd(ch, who, text, by, extra) {
      const m = Object.assign({ id: newId("CM"), chat_id: ch.id, who, text: String(text || "").slice(0, 4000), by: by ? by.id : null, by_name: by ? by.name : "", at: nowIso() }, extra || {});
      store.put("chat_messages", m); ch.last_msg_at = m.at;
      if (who === "client") { ch.last_client_at = m.at; ch.unread_staff = (ch.unread_staff || 0) + 1; }
      if (who === "staff" || who === "ai") ch.unread_client = (ch.unread_client || 0) + 1;
      if (who === "staff") ch.last_staff_at = m.at;
      return m;
    }
    function chatOf(x, create) {
      let ch = store.all("chats").filter(z => z.client_id === x.id && z.status !== "closed").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (!ch && create) {
        const l = leadOfClient(x);
        ch = { id: newId("CH"), client_id: x.id, lead_id: l ? l.id : null, owner_id: l ? l.owner_id || null : null, status: chatAiOn() ? "ai" : "new", routed: null, assigned_to: null, created_at: nowIso(), last_msg_at: nowIso(), unread_staff: 0, unread_client: 0, summary: "", rating: null };
        store.put("chats", ch);
      }
      return ch || null;
    }
    // AI is on when switched on in settings and the server has a key (the server says so through aiReady)
    let aiReady = () => false, aiInfo = () => ({});
    const chatAiOn = () => chatCfg().ai.enabled && aiReady();
    const pubChatMsg = m => ({ id: m.id, who: m.who, text: m.text, by_name: m.who === "staff" ? m.by_name : m.who === "ai" ? "Absel Assistant" : "", at: m.at });
    function chatClientView(x, ch) {
      const cfg = chatCfg(), hrs = chatHours(), l = leadOfClient(x), owner = l && l.owner_id ? store.get("users", l.owner_id) : null;
      const msgs = ch ? chatMsgs(ch.id).filter(m => !m.internal).map(pubChatMsg) : [];
      return {
        enabled: !!cfg.enabled, team_online: hrs.open, next_open: hrs.next_open_label || "", hours: chatHoursText(cfg), ai: chatAiOn(),
        welcome: fillChat(cfg.welcome, x), owner_name: owner ? owner.name.split(" ")[0] : "",
        chat: ch ? { id: ch.id, status: ch.status, with_person: ["waiting", "open"].includes(ch.status), staff_name: ch.assigned_to ? (store.get("users", ch.assigned_to) || {}).name || "" : "", rated: ch.rating != null } : null,
        messages: msgs, unread: ch ? ch.unread_client || 0 : 0,
      };
    }
    function chatHoursText(cfg) {
      const open = CHAT_DAYS.filter(d => cfg.days[d] && cfg.days[d].open);
      if (!open.length) return "";
      const same = open.every(d => cfg.days[d].from === cfg.days[open[0]].from && cfg.days[d].to === cfg.days[open[0]].to);
      const t = d => istLabel(Date.UTC(2026, 0, 1) - IST * 60000 + hmMin(cfg.days[d].from) * 60000) + " – " + istLabel(Date.UTC(2026, 0, 1) - IST * 60000 + hmMin(cfg.days[d].to) * 60000);
      const wk = ["mon", "tue", "wed", "thu", "fri"];
      const days = open.length === 5 && wk.every(d => open.includes(d)) ? "Mon–Fri" : open.length === 7 ? "every day" : open.map(d => CHAT_DAY_NAMES[d].slice(0, 3)).join(", ");
      return same ? t(open[0]) + " IST, " + days : days + " (IST)";
    }
    // The client opens the chat (and polls it): reading marks staff and AI messages as read
    function portalChat(c) {
      const x = clientOf(c); if (!chatCfg().enabled) return { enabled: false };
      const ch = chatOf(x, false);
      if (ch && ch.unread_client) { ch.unread_client = 0; ch.client_seen_at = nowIso(); store.put("chats", ch); } else if (ch) { ch.client_seen_at = nowIso(); store.put("chats", ch); }
      return chatClientView(x, ch);
    }
    function portalChatUnread(c) { const x = clientOf(c); if (!chatCfg().enabled) return { enabled: false, unread: 0 }; const ch = chatOf(x, false); return { enabled: true, unread: ch ? ch.unread_client || 0 : 0 }; }
    const chatRate = new Map();
    // A client message. Returns ai: true when the server should ask the AI now.
    function portalChatSend(c, text) {
      const x = clientOf(c); if (!chatCfg().enabled) throw new CrmError("Chat is not available right now.");
      const t = String(text == null ? "" : text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 1000);
      if (!t) throw new CrmError("Type a message first.");
      const now = nowMs(), r = (chatRate.get(x.id) || []).filter(z => now - z < 60000); if (r.length >= 15) throw new CrmError("You're sending messages very fast. Please wait a moment."); r.push(now); chatRate.set(x.id, r);
      const ch = chatOf(x, true); ch.client_seen_at = nowIso();
      if (ch.status === "new" && chatAiOn()) ch.status = "ai";
      chatAdd(ch, "client", t);
      let ai = false;
      if (ch.status === "ai" && chatAiOn()) ai = true;
      else if (ch.status === "new") chatHandover(ch, x, "no_ai");
      else if (ch.status === "open" && ch.assigned_to) notify(ch.assigned_to, `Chat: ${x.first_name} ${x.last_name}: ${t.slice(0, 80)}`, ch.lead_id, "chat");
      store.put("chats", ch);
      return Object.assign(chatClientView(x, ch), { ask_ai: ai ? ch.id : null });
    }
    function portalChatTeam(c) {
      const x = clientOf(c); if (!chatCfg().enabled) throw new CrmError("Chat is not available right now.");
      const ch = chatOf(x, true);
      if (!["waiting", "open"].includes(ch.status)) { chatAdd(ch, "client", "I want to talk to someone from the team", null, { auto: true }); chatHandover(ch, x, "asked"); }
      store.put("chats", ch); return chatClientView(x, ch);
    }
    function portalChatRate(c, up) {
      const x = clientOf(c), ch = chatOf(x, false); if (!ch) return { ok: true };
      ch.rating = up ? 1 : 0; ch.rated_at = nowIso(); store.put("chats", ch); return chatClientView(x, ch);
    }
    // Hand the chat to a person: the client's sales owner first (if set and they are online), else the support queue
    function chatHandover(ch, x, reason, summary) {
      const cfg = chatCfg(), hrs = chatHours(), owner = ch.owner_id && store.get("users", ch.owner_id);
      Object.assign(ch, { status: "waiting", waiting_since: nowIso(), handover_reason: reason, summary: summary || ch.summary || "" });
      const ownerFirst = cfg.route === "owner_first" && owner && owner.active !== false;
      ch.routed = ownerFirst ? "owner" : "queue"; ch.routed_at = nowIso(); ch.timer_from = hrs.open ? nowIso() : (hrs.next_open_at || nowIso()); // the owner's minutes only run while the team is in
      const name = ownerFirst ? owner.name.split(" ")[0] : "our support team";
      if (!hrs.open) chatAdd(ch, "system", fillChat(cfg.offline_msg, x, { owner_name: ownerFirst ? name + ", your account manager," : "Our support team", next_open: hrs.next_open_label || "the next working day" }));
      else if (ownerFirst) chatAdd(ch, "system", `Connecting you to ${name}, your account manager. If ${name} is busy, the next free person from our support team will join within ${cfg.owner_minutes} minutes.`);
      else chatAdd(ch, "system", "Connecting you to our support team. Someone will join shortly.");
      const who = ownerFirst ? [owner.id] : chatTeam();
      who.forEach(id => notify(id, `Chat waiting: ${x.first_name} ${x.last_name}${summary ? " · " + summary.slice(0, 90) : ""}`, ch.lead_id, "chat"));
      const l = ch.lead_id && store.get("leads", ch.lead_id); if (l) { activity(l, SYSTEM, "portal", { label: "Client chat: asked for a person" + (reason === "ai" ? " (handed over by the AI)" : "") }); saveLead(l); }
    }
    // Every minute: a chat the sales owner didn't take in time goes to the support queue
    function chatTick() {
      const cfg = chatCfg(); if (!cfg.enabled) return;
      const lim = Math.max(1, Number(cfg.owner_minutes) || 3) * 60000;
      store.all("chats").filter(ch => ch.status === "waiting" && ch.routed === "owner" && nowMs() - Date.parse(ch.timer_from || ch.routed_at) >= lim).forEach(ch => {
        ch.routed = "queue"; ch.routed_at = nowIso(); store.put("chats", ch);
        const x = store.get("clients", ch.client_id) || {};
        chatTeam().forEach(id => notify(id, `Chat waiting in the support queue: ${x.first_name || ""} ${x.last_name || ""}`, ch.lead_id, "chat"));
      });
    }

    /* What the AI may know: the client's own records, as the client area shows them, filtered by the settings */
    function chatAiContext(chatId) {
      const ch = store.get("chats", chatId); if (!ch || ch.status !== "ai") return null;
      const x = store.get("clients", ch.client_id), cfg = chatCfg(), may = cfg.ai.may, l = leadOfClient(x), owner = l && l.owner_id ? store.get("users", l.owner_id) : null;
      const facts = { client: { first_name: x.first_name, last_name: x.last_name, country: x.country, email_confirmed: !!x.email_verified_at, account_manager: owner ? owner.name : null } };
      if (may.kyc) facts.kyc = { status: (x.kyc || {}).status || "not uploaded", note_from_our_team: (x.kyc || {}).reason || (x.kyc || {}).note || "" };
      if (may.accounts) facts.trading_accounts = store.all("accounts").filter(a => a.client_id === x.id && a.status !== "released").map(a => ({ login: a.login, kind: a.kind, type: a.type_name, status: a.status, balance_usd: a.balance, leverage: a.leverage, server: a.server, reject_reason: a.reject_reason || undefined }));
      const pays = store.all("payments").filter(p => p.client_id === x.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
      const pay = p => ({ reference: p.reference, type: p.type === "ib_payout" ? "partner payout" : p.type, method: p.method_name, amount_usd: p.amount, status: p.status, requested_at: p.created_at, approved_at: p.approved_at || undefined, completed_at: p.completed_at || undefined, declined_reason: p.reject_reason || undefined, account: (store.get("accounts", p.account_id) || {}).login });
      if (may.deposits) facts.deposits = pays.filter(p => p.type === "deposit").slice(0, 8).map(pay);
      if (may.withdrawals) facts.withdrawals_and_transfers = pays.filter(p => p.type !== "deposit" && (p.type !== "ib_payout" || may.ib)).slice(0, 8).map(pay);
      if (may.bonuses && l) facts.bonuses = store.all("bonuses").filter(b => b.lead_id === l.id).slice(-5).map(b => ({ amount_usd: b.amount, status: b.status, campaign: b.campaign_name || b.kind || "", expires_at: b.expires_at || undefined }));
      if (may.ib) { const pt = partnerOfClient(x.id); if (pt) { const ln = store.all("commissions").filter(z => z.partner_id === pt.id); facts.partner = { status: pt.status, code: pt.code, commission_pending_usd: money2(sum(ln.filter(z => z.status === "pending").map(z => z.amount))), commission_available_usd: money2(sum(ln.filter(z => z.status === "approved" && !z.payout_id).map(z => z.amount))), minimum_payout_usd: Number(ibCfg().payout_min) || 50 }; } }
      const hrs = chatHours(), msgs = chatMsgs(ch.id).filter(m => !m.internal && m.who !== "system").slice(-16).map(m => ({ role: m.who === "client" ? "user" : "assistant", text: m.text }));
      return { chat_id: ch.id, facts, knowledge: String(cfg.ai.knowledge || "").slice(0, 6000), langs: cfg.ai.langs, handover: cfg.ai.handover, team_online: hrs.open, next_open: hrs.next_open_label || "", hours: chatHoursText(cfg), company: settings().company || "Absel Global", today: nowIso().slice(0, 10), messages: msgs };
    }
    // The AI's answer: shown to the client; a handover sends it to a person with the AI's one-line summary for staff
    function chatAiReply(chatId, out) {
      const ch = store.get("chats", chatId); if (!ch) return null;
      const x = store.get("clients", ch.client_id);
      if (ch.status === "ai") {
        if (out && out.reply) chatAdd(ch, "ai", out.reply);
        if (!out || out.error || out.handover) chatHandover(ch, x, out && out.handover ? "ai" : "ai_error", out && out.summary ? clean(out.summary, 300) : "");
        if (out && out.summary) ch.summary = clean(out.summary, 300);
        if (out && out.lang) ch.lang = clean(out.lang, 20);
        store.put("chats", ch);
      }
      return chatClientView(x, ch);
    }

    /* ---------- back office ---------- */
    const chatRow = (ch, u) => {
      const x = store.get("clients", ch.client_id) || {}, last = chatMsgs(ch.id).filter(m => !m.internal).slice(-1)[0];
      const owner = ch.owner_id && store.get("users", ch.owner_id), who = ch.assigned_to && store.get("users", ch.assigned_to);
      const left = ch.status === "waiting" && ch.routed === "owner" ? Math.max(0, Math.round(((Date.parse(ch.timer_from || ch.routed_at) + (Number(chatCfg().owner_minutes) || 3) * 60000) - nowMs()) / 1000)) : null;
      return { id: ch.id, client_id: ch.client_id, name: `${x.first_name || ""} ${x.last_name || ""}`.trim(), email: x.email || "", status: ch.status, routed: ch.routed, owner_name: owner ? owner.name : "", assigned_name: who ? who.name : "", mine: ch.assigned_to === u.id,
        last: last ? (last.who === "client" ? "" : last.who === "ai" ? "AI: " : last.who === "staff" ? (last.by === u.id ? "You: " : last.by_name.split(" ")[0] + ": ") : "") + last.text.slice(0, 120) : "", last_at: ch.last_msg_at, waiting_since: ch.waiting_since || null, owner_seconds_left: left,
        unread: ch.unread_staff || 0, summary: ch.summary || "", lang: ch.lang || "", rating: ch.rating, created_at: ch.created_at };
    };
    function listChats(u, f = {}) {
      need(u, isChatStaffOrOwner, "You don't have access to chats.");
      const tab = f.tab || "waiting", rows = store.all("chats").filter(ch => canSeeChat(u, ch)).filter(ch => tab === "waiting" ? ch.status === "waiting" : tab === "mine" ? ch.assigned_to === u.id && ch.status === "open" : tab === "open" ? ["waiting", "open"].includes(ch.status) : true);
      return rows.sort((a, b) => (b.last_msg_at || "").localeCompare(a.last_msg_at || "")).slice(0, 300).map(ch => chatRow(ch, u));
    }
    const isChatStaffOrOwner = u => isChatStaff(u) || isSalesRole(u.role);
    function getChat(u, id) {
      const ch = store.get("chats", id); if (!ch || !canSeeChat(u, ch)) throw new CrmError("Chat not found.", 404);
      if (ch.assigned_to === u.id && ch.unread_staff) { ch.unread_staff = 0; store.put("chats", ch); }
      const x = store.get("clients", ch.client_id) || {}, l = leadOfClient(x);
      const pays = store.all("payments").filter(p => p.client_id === x.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6);
      return Object.assign(chatRow(ch, u), {
        messages: chatMsgs(ch.id).map(m => ({ id: m.id, who: m.who, text: m.text, by_name: m.by_name, mine: m.by === u.id, internal: !!m.internal, at: m.at })),
        client: { id: x.id, reference: x.reference || "", country: x.country || "", kyc: (x.kyc || {}).status || "none", lead_id: l ? l.id : null,
          accounts: store.all("accounts").filter(a => a.client_id === x.id && a.status === "open").map(a => ({ login: a.login, kind: a.kind, type: a.type_name, balance: a.balance })),
          payments: pays.map(p => ({ id: p.id, reference: p.reference, type: p.type, method: p.method_name, amount: p.amount, status: p.status, at: p.created_at })) },
        can_take: ["waiting", "open"].includes(ch.status) && ch.assigned_to !== u.id, can_reply: ch.assigned_to === u.id && ch.status === "open",
      });
    }
    function chatTake(u, id) {
      const ch = store.get("chats", id); if (!ch || !canSeeChat(u, ch)) throw new CrmError("Chat not found.", 404);
      if (ch.status === "closed") throw new CrmError("This chat is closed.");
      const prev = ch.assigned_to && ch.assigned_to !== u.id ? store.get("users", ch.assigned_to) : null;
      Object.assign(ch, { status: "open", assigned_to: u.id, taken_at: nowIso(), unread_staff: 0 });
      chatAdd(ch, "system", prev ? `${u.name.split(" ")[0]} took over the chat from ${prev.name.split(" ")[0]}` : `${u.name.split(" ")[0]} joined the chat`);
      store.put("chats", ch); return getChat(u, id);
    }
    function chatReply(u, id, text) {
      const ch = store.get("chats", id); if (!ch || !canSeeChat(u, ch)) throw new CrmError("Chat not found.", 404);
      if (ch.assigned_to !== u.id || ch.status !== "open") throw new CrmError("Take the chat first.");
      const t = String(text == null ? "" : text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 2000); if (!t) throw new CrmError("Type a reply first.");
      chatAdd(ch, "staff", t, u); ch.unread_staff = 0;
      // email the client when they're not looking at the chat (at most one email per chat every 30 minutes)
      const away = !ch.client_seen_at || nowMs() - Date.parse(ch.client_seen_at) > 120000, cool = !ch.emailed_at || nowMs() - Date.parse(ch.emailed_at) > 30 * 60000;
      if (chatCfg().email_on_reply && away && cool) { const x = store.get("clients", ch.client_id); if (x && clientMail(x, "tpl_chat_reply", { agent_name: u.name.split(" ")[0] })) ch.emailed_at = nowIso(); }
      store.put("chats", ch); return getChat(u, id);
    }
    function chatHandBack(u, id) {
      const ch = store.get("chats", id); if (!ch || !canSeeChat(u, ch)) throw new CrmError("Chat not found.", 404);
      if (ch.assigned_to !== u.id) throw new CrmError("Take the chat first.");
      if (!chatAiOn()) throw new CrmError("The AI assistant is off, so the chat can't be handed back to it.");
      Object.assign(ch, { status: "ai", assigned_to: null, routed: null, waiting_since: null });
      chatAdd(ch, "system", "Our assistant will take it from here. Tap \"Talk to our team\" any time to reach a person.");
      store.put("chats", ch); return getChat(u, id);
    }
    function chatClose(u, id) {
      const ch = store.get("chats", id); if (!ch || !canSeeChat(u, ch)) throw new CrmError("Chat not found.", 404);
      if (ch.status === "closed") return getChat(u, id);
      if (ch.assigned_to && ch.assigned_to !== u.id && !isAdmin(u) && !isMgr(u)) throw new CrmError("Only the person handling it, or a manager, can close this chat.");
      Object.assign(ch, { status: "closed", closed_at: nowIso(), closed_by: u.id });
      chatAdd(ch, "system", "This chat was closed. Send a new message any time to start again.");
      store.put("chats", ch); return getChat(u, id);
    }
    function chatSettingsView(u) {
      need(u, isAdmin, "Only admins can change chat settings.");
      return Object.assign(chatCfg(), { ai_key_set: aiReady(), ai_keys: aiInfo(), staff: store.all("users").filter(x => x.active !== false).map(x => ({ id: x.id, name: x.name, role: x.role })).sort((a, b) => a.name.localeCompare(b.name)), hours_text: chatHoursText(chatCfg()), now: chatHours() });
    }
    function saveChatSettings(u, p = {}) {
      need(u, isAdmin, "Only admins can change chat settings.");
      const cur = chatCfg(), s = settings(), n = clone(cur), bad = {};
      if (p.enabled !== undefined) n.enabled = !!p.enabled;
      if (p.route !== undefined) n.route = p.route === "support" ? "support" : "owner_first";
      if (p.owner_minutes !== undefined) { const m = Math.round(Number(p.owner_minutes)); if (!(m >= 1 && m <= 60)) bad.owner_minutes = "1 to 60 minutes"; else n.owner_minutes = m; }
      if (p.team !== undefined) n.team = [...new Set(arr(p.team).filter(id => store.get("users", id)))];
      ["alert_sound", "email_on_reply"].forEach(k => { if (p[k] !== undefined) n[k] = !!p[k]; });
      if (p.days) CHAT_DAYS.forEach(d => { const v = p.days[d]; if (!v) return; const from = String(v.from || ""), to = String(v.to || ""); if (v.open && (!HM.test(from) || !HM.test(to) || hmMin(from) >= hmMin(to))) bad["day_" + d] = "Opening time must be before closing time (HH:MM)"; n.days[d] = { open: !!v.open, from: HM.test(from) ? from : cur.days[d].from, to: HM.test(to) ? to : cur.days[d].to }; });
      if (p.holidays !== undefined) n.holidays = [...new Set(arr(p.holidays).map(z => String(z).trim()).filter(z => /^\d{4}-\d{2}-\d{2}$/.test(z)))].sort().slice(0, 100);
      if (p.welcome !== undefined) n.welcome = clean(p.welcome, 400) || CHAT_DEFAULT.welcome;
      if (p.offline_msg !== undefined) n.offline_msg = clean(p.offline_msg, 400) || CHAT_DEFAULT.offline_msg;
      if (p.ai) {
        if (p.ai.enabled !== undefined) n.ai.enabled = !!p.ai.enabled;
        if (p.ai.provider !== undefined) n.ai.provider = p.ai.provider === "claude" ? "claude" : "gemini";
        ["model_gemini", "model_claude"].forEach(k => { if (p.ai[k] === undefined) return; const m = String(p.ai[k] || "").trim(); if (!/^[a-z0-9][a-z0-9.\-]{2,60}$/i.test(m)) bad[k] = "Enter a model name like " + CHAT_DEFAULT.ai[k]; else n.ai[k] = m; });
        if (p.ai.langs !== undefined) { n.ai.langs = arr(p.ai.langs).filter(z => ["en", "hi", "hinglish"].includes(z)); if (!n.ai.langs.length) bad.langs = "Pick at least one language"; }
        if (p.ai.may) Object.keys(n.ai.may).forEach(k => { if (p.ai.may[k] !== undefined) n.ai.may[k] = !!p.ai.may[k]; });
        if (p.ai.handover) Object.keys(n.ai.handover).forEach(k => { if (p.ai.handover[k] !== undefined) n.ai.handover[k] = !!p.ai.handover[k]; });
        if (p.ai.knowledge !== undefined) n.ai.knowledge = String(p.ai.knowledge || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, 6000);
      }
      if (Object.keys(bad).length) throw new CrmError(Object.values(bad)[0], 422, bad);
      s.chat = n; store.put("settings", s);
      logSecurity(u, "chat_settings", null, { detail: "Chat settings changed" + (cur.enabled !== n.enabled ? (n.enabled ? " (chat switched on)" : " (chat switched off)") : "") });
      return chatSettingsView(u);
    }
    const chatBadge = u => store.get("users", u.id) && isChatStaffOrOwner(u) ? store.all("chats").filter(ch => canSeeChat(u, ch) && (ch.status === "waiting" || (ch.status === "open" && ch.assigned_to === u.id && ch.unread_staff))).length : 0;

    function meta(u) {
      const s = settings();
      const me = store.get("users", u.id);
      return {
        user: me ? Object.assign({}, u, publicUser(me)) : u, gate: me ? gate(u) : null, channel_alerts: channelAlerts(u), stages: STAGES, outcomes: OUTCOMES, qa_fields: QA_FIELDS, lost_reasons: s.lost_reasons, roles: ROLES, role_labels: ROLE_LABELS, triggers: TRIGGERS, template_vars: TEMPLATE_VARS,
        checklist: CHECKLIST, deposit_methods: DEPOSIT_METHODS, paid_fields: paidFields(), fx_inr: fxInr(), qa_criteria: QA_CRITERIA, break_reasons: BREAK_REASONS, campaign_channels: CAMPAIGN_CHANNELS,
        status: me ? myStatus(u) : null, inbox_unread: me ? inboxUnread(u) : 0,
        deposits_pending: me && isMgr(u) ? store.all("deposits").filter(d => d.status === "pending").length : 0,
        broadcasts_pending: me && isMktMgr(u) ? store.all("broadcasts").filter(b => b.status === "pending_approval").length : 0,
        bonuses_pending: me && isMgr(u) ? store.all("bonuses").filter(b => b.status === "requested" || arr(b.withdrawals).some(w => w.status === "requested")).length : 0,
        bonus: bonusCfg(), triggers_time: [...TIME_TRIGGERS],
        ops_pending: me && isKyc(u) ? (() => { const o = opsOverview(u).queues; return { kyc: o.kyc, accounts: isOps(u) ? o.accounts : 0, money: isOps(u) ? o.deposits + o.withdrawals + o.transfers : 0 }; })() : null,
        lifecycle: LIFECYCLE, segments: SEGMENTS.map(x => ({ id: x.id, label: x.label })),
        kyc_kinds: KYC_KINDS, portal: { account_types: portalCfg().account_types, methods: portalCfg().methods.map(m => ({ id: m.id, name: m.name })), second_approval_over: portalCfg().second_approval_over, default_server: portalCfg().default_server },
        ib: { applications: me && (isPartnerships(u) || isKyc(u)) ? store.all("partners").filter(p => p.status === "applied" && (mayPartners(u) || p.kind === "company")).length : 0, payouts: me && isOps(u) ? store.all("payments").filter(p => p.type === "ib_payout" && OPEN_PAY.includes(p.status)).length : 0 },
        mt5: { mode: mt5Mode(), account_creation_enabled: !!mt5Cfg().account_creation_enabled, auto_demo: !!mt5Cfg().auto_demo, money: mt5Money(), money_second_over: moneyLimit(), demo_groups: demoGroups(), demo_from: DEMO_FROM(), demo_to: DEMO_TO(), demo_inactive_days: demoDays(), match_after_hours: matchHours(), unlinked: me && isOps(u) ? store.all("mt5_unlinked").filter(x => x.status === "open").length : 0 },
        reviews_new: me ? store.all("reviews").filter(r => r.agent_id === u.id && !r.acknowledged_at).length : 0,
        users: store.all("users").filter(x => x.active !== false).map(x => ({ id: x.id, name: x.name, role: x.role, team: x.team || "", sales: isSalesRole(x.role) })).sort((a, b) => a.name.localeCompare(b.name)),
        campaigns: store.all("campaigns").map(c => ({ id: c.id, name: c.name, utm_source: c.utm_source, utm_campaign: c.utm_campaign, channel: c.channel })).sort((a, b) => a.name.localeCompare(b.name)),
        utm_campaigns: [...new Set(store.all("leads").map(l => l.utm_campaign).filter(Boolean))].sort(),
        cities: [...new Set(store.all("leads").map(l => l.city).filter(Boolean))].sort().slice(0, 300),
        templates: store.all("templates").filter(t => t.active !== false).map(t => ({ id: t.id, name: t.name, channel: t.channel, wa_template_name: t.wa_template_name })),
        settings: { company: s.company, sla_minutes: s.sla_minutes, tz_offset_min: s.tz_offset_min, register_url: s.register_url, whatsapp_number: s.whatsapp_number, currency: s.currency, site_url: s.site_url, deposit_approval: s.deposit_approval, broadcast_approval: s.broadcast_approval, broadcast_cap_days: s.broadcast_cap_days, broadcast_rate_per_min: s.broadcast_rate_per_min, stuck_days: s.stuck_days },
        countries: [...new Set(store.all("leads").map(l => l.country).filter(Boolean))].sort(),
        restricted_countries: COUNTRY_DATA.restricted, risk_high: canRisk(u) ? store.all("risk_alerts").filter(a => a.severity === "High" && ["new", "review"].includes(a.status)).length : 0,
        sources: [...new Set(store.all("leads").map(l => l.utm_source || "direct"))].sort(),
        unread: store.all("notifications").filter(n => n.user_id === u.id && !n.read).length,
        chat: { enabled: !!chatCfg().enabled, waiting: me ? chatBadge(u) : 0, can: me ? isChatStaffOrOwner(u) : false, sound: !!chatCfg().alert_sound, ai_on: chatAiOn() },
      };
    }
    function ensureDefaults() {
      settings();
      if (!store.all("templates").length) DEFAULT_TEMPLATES.forEach(t => store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(t))));
      if (!store.all("automations").length) DEFAULT_AUTOMATIONS.forEach(a => store.put("automations", Object.assign({ created_at: nowIso() }, clone(a))));
      const s = settings();
      if ((s.defaults_version || 1) < 2) { // version 2: pre-deposit reminders and marketing templates
        V2_TEMPLATES.forEach(t => { if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(t))); });
        V2_AUTOMATIONS.forEach(a => { if (!store.get("automations", a.id)) store.put("automations", Object.assign({ created_at: nowIso() }, clone(a))); });
        // Leads funded before deposit tracking existed get a verified deposit record, so targets and reports stay complete
        const has = new Set(store.all("deposits").map(d => d.lead_id));
        store.all("leads").filter(l => l.stage === "funded" && !has.has(l.id)).forEach(l => store.put("deposits", { id: newId("D"), lead_id: l.id, owner_id: l.owner_id, amount: Number(l.deposit_amount) || 0, currency: s.currency || "USD", method: "", tx_ref: "", account_id: l.account_id || "", deposited_at: l.funded_at || l.updated_at || nowIso(), proof_file_id: null, note: "Recorded before deposit verification was switched on", status: "verified", is_ftd: true, created_by: "system", created_at: nowIso(), verified_by: "system", verified_at: nowIso(), reject_reason: "" }));
        s.defaults_version = 2; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 3) { // version 3: optional demo and company-funded account journey
        V3_TEMPLATES.forEach(t => { if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(t))); });
        V3_AUTOMATIONS.forEach(a => { if (!store.get("automations", a.id)) store.put("automations", Object.assign({ created_at: nowIso() }, clone(a))); });
        s.defaults_version = 3; store.put("settings", s);
      }
      // templates added later without a version bump: put in any that are missing
      V4_TEMPLATES.filter(t => ["tpl_portal_restricted"].includes(t.id) && !store.get("templates", t.id)).forEach(t => store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(t))));
      if ((s.defaults_version || 1) < 4) { // version 4: client area. Clients see the Absel Global name only.
        V4_TEMPLATES.forEach(t => { if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(t))); });
        if (s.company === "Absel Markets") s.company = "Absel Global";
        if (s.support_email === "support@abselmarkets.com") s.support_email = "support@abselglobal.com";
        if (/client\.abselmarkets\.com/.test(s.register_url || "")) s.register_url = (s.site_url || "https://abselglobal.com") + "/portal/#register";
        if (/client\.abselmarkets\.com/.test(s.login_url || "")) s.login_url = (s.site_url || "https://abselglobal.com") + "/portal/";
        const ids = new Set(DEFAULT_TEMPLATES.concat(V2_TEMPLATES, V3_TEMPLATES).map(t => t.id));
        store.all("templates").filter(t => ids.has(t.id)).forEach(t => { const b = rebrand(t.body), sj = rebrand(t.subject); if (b !== t.body || sj !== t.subject) { t.body = b; t.subject = sj; store.put("templates", t); } });
        s.defaults_version = 4; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 5) { // version 5: lifecycle automations; every client-area account linked to a lead
        V5_TEMPLATES.forEach(t => { if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(t))); });
        V5_AUTOMATIONS.forEach(a => { if (!store.get("automations", a.id)) store.put("automations", Object.assign({ created_at: nowIso() }, clone(a))); });
        s.defaults_version = 5; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 6) { // version 6: IB / partner programme (emails and a starting commission plan)
        V6_TEMPLATES.forEach(t => { if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(t))); });
        if (!store.all("ib_plans").length) store.put("ib_plans", Object.assign({ created_at: nowIso() }, clone(DEFAULT_IB_PLAN)));
        s.defaults_version = 6; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 7) { // version 7: branded emails, categories, system emails and the full client journey
        const allSeeds = DEFAULT_TEMPLATES.concat(V2_TEMPLATES, V3_TEMPLATES, V4_TEMPLATES, V5_TEMPLATES, V6_TEMPLATES), report = { cleaned: [], left_alone: [], automations_left_alone: [] };
        // Bodies: only text that still matches the original seed changes. Anything staff edited stays as it is.
        allSeeds.forEach(seed => {
          const cur = store.get("templates", seed.id); if (!cur) return;
          const next = V7_REWORDED[seed.id] || (seed.channel === "email" ? stripFooter(seed.body) : seed.body);
          if (next === seed.body) return;
          if (cur.body === seed.body) { cur.body = next; store.put("templates", cur); report.cleaned.push(cur.name); } else report.left_alone.push(cur.name);
        });
        store.all("templates").forEach(cur => { if (!cur.category) { cur.category = V7_CATEGORIES[cur.id] || "marketing"; store.put("templates", cur); } });
        V7_TEMPLATES.forEach(x => { if (!store.get("templates", x.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, clone(x))); });
        // #4 and #21 change an existing automation, unless staff edited it: then it's listed and left alone
        const demo = store.get("automations", "auto_demo_given"), emailStep = { type: "send_email", template_id: "tpl_demo_ready", skip_if_sent: ["tpl_portal_account"], skip_within_minutes: 10 };
        if (demo && !demo.updated_at) { demo.actions = [emailStep].concat(arr(demo.actions)); store.put("automations", demo); }
        else { if (demo) report.automations_left_alone.push(demo.name); if (!store.get("automations", "auto_demo_email")) store.put("automations", { id: "auto_demo_email", created_at: nowIso(), name: "Demo given: email login and server", active: true, trigger: { type: "demo_given" }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [emailStep] }); }
        const funded = store.get("automations", "auto_funded");
        if (funded && !funded.updated_at) { arr(funded.actions).filter(a => a.template_id === "tpl_funded_email").forEach(a => { a.skip_if_sent = ["tpl_portal_deposit"]; a.skip_within_minutes = 1440; }); store.put("automations", funded); }
        else if (funded) report.automations_left_alone.push(funded.name);
        // New time-based automations start from now: clients already past that point aren't messaged all at once on the first start
        const fresh = V7_AUTOMATIONS.filter(a => !store.get("automations", a.id));
        fresh.forEach(a => store.put("automations", Object.assign({ created_at: nowIso() }, clone(a))));
        withFacts(() => fresh.filter(a => a.active !== false && TIME_TRIGGERS.has(a.trigger.type)).forEach(a => store.all("leads").filter(l => OPEN.has(l.stage) || l.stage === "funded" || l.client_id).forEach(l => { if (triggerOk(a, l) && conditionsOk(a.conditions, l)) store.put("jobs", { id: newId("J"), rule_id: a.id, lead_id: l.id, event: a.trigger.type, ev: null, run_at: nowIso(), status: "skipped", result: "Already past this point when the automation was added", created_at: nowIso(), done_at: nowIso() }); })));
        s.messages_upgrade = report; s.defaults_version = 7; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 8) { // version 8: bonus emails, and UPI / Offline / Local bank transfer (switched off until an admin turns them on)
        V8_TEMPLATES.forEach(x => { if (!store.get("templates", x.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: x.id !== "tpl_bonus_back" }, clone(x))); });
        s.portal = s.portal || {}; s.portal.methods = arr(s.portal.methods);
        DEFAULT_SETTINGS.portal.methods.filter(m => ["upi", "offline", "localbank"].includes(m.id)).forEach(m => { if (!s.portal.methods.some(z => z.id === m.id)) s.portal.methods.push(Object.assign(clone(m), { enabled: false })); });
        if (!s.portal.fx) s.portal.fx = clone(DEFAULT_SETTINGS.portal.fx);
        s.defaults_version = 8; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 9) { // version 9: client chat (switched off until an admin turns it on)
        const t = { id: "tpl_chat_reply", channel: "email", category: "transactional", name: "Client chat: our team replied", subject: "{{agent_name}} replied to your message", preheader: "Open the chat in your client area to read it.", body: "Hi {{first_name}},\n\n{{agent_name}} from our team replied to your chat message.\n\nSign in to your client area to read it and reply: {{login_url}}\n\nThe {{company}} team" };
        if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, t));
        s.defaults_version = 9; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 10) { // version 10: client demo emails (practice balance, 7-day release)
        const add = t => { if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true, channel: "email", category: "transactional" }, t)); };
        add({ id: "tpl_portal_demo", name: "Client area: demo account opened", subject: "Your demo account is ready, {{first_name}}", preheader: "Practice account: not real money.",
          body: "Hi {{first_name}},\n\nYour demo (practice) account is open.\n\nMT5 login: {{login}}\nServer: {{server}}\nLeverage: 1:{{leverage}}\nPractice balance: ${{balance}}\n\nYour password is shown once in your client area.\n\nPlease note:\n• This is a demo account for practice. The balance is not real money and can't be withdrawn or transferred.\n• If you don't log in or trade for {{days}} days, the account is released automatically: its history is deleted, it's removed from your client area, and the login may be given to someone else.\n• You can ask for a new demo account any time from your client area.\n\nThe {{company}} team" });
        add({ id: "tpl_portal_demo_released", name: "Client area: demo account released", subject: "Your demo account {{login}} was released", preheader: "Open a new demo any time.",
          body: "Hi {{first_name}},\n\nYour demo account {{login}} was released because it wasn't used for {{days}} days. Its history was deleted and it no longer shows in your client area.\n\nYou can open a new demo account any time from your client area.\n\nThe {{company}} team" });
        s.defaults_version = 10; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 11) { // version 11: Quick Start (code email, team alert for the waiting ID check)
        const add = t => { if (!store.get("templates", t.id)) store.put("templates", Object.assign({ created_at: nowIso(), active: true, channel: "email", category: "transactional", system: true }, t)); };
        add({ id: "tpl_sys_qs_code", name: "System: Quick Start code", subject: "{{code}} is your {{company}} code", preheader: "Enter it on the sign-up page. It works for 10 minutes.",
          body: "Hi {{first_name}},\n\nYour code to confirm your email for {{company}} is:\n\n{{code}}\n\nEnter it on the sign-up page. It works for 10 minutes. If you didn't ask for it, ignore this email." });
        add({ id: "tpl_sys_qs_kyc", name: "System: Quick Start ID check waiting (team)", audience: "team", subject: "Quick Start: {{full_name}} is waiting for the ID check", preheader: "The customer is on the waiting screen now.",
          body: "{{full_name}} ({{country}}) sent their ID and selfie on the Quick Start page and is waiting on screen.\n\nAccount chosen: {{account_type}}\n\nOpen KYC review in the back office and approve or ask for a new photo. Approving opens the MT5 account and adds the joining bonus.\n\n{{button:Open KYC review|{{login_url}}}}" });
        s.defaults_version = 11; store.put("settings", s);
      }
      if ((s.defaults_version || 1) < 12) { // version 12: WhatsApp service messages for bonus campaigns (off until linked in Settings › WhatsApp)
        [["tpl_wa_joining_bonus", "Joining bonus credited (WhatsApp)", JOINING_WA_TEXT, ["first_name", "amount", "login"], "auto_wa_joining_bonus", "Joining bonus credited: WhatsApp", "joining_bonus_credited"],
         ["tpl_wa_ftd_bonus", "First deposit bonus credited (WhatsApp)", FTD_WA_TEXT, ["first_name", "amount", "login", "deposit_amount"], "auto_wa_ftd_bonus", "First deposit bonus credited: WhatsApp", "ftd_bonus_credited"],
         ["tpl_wa_deposit_bonus", "Deposit bonus credited (WhatsApp)", DEP_WA_TEXT, ["first_name", "amount", "login", "deposit_amount"], "auto_wa_deposit_bonus", "Deposit bonus credited: WhatsApp", "deposit_bonus_credited"]].forEach(([tid, tname, body, params, aid, aname, trig]) => {
          if (!store.get("templates", tid)) store.put("templates", Object.assign({ created_at: nowIso(), active: true }, wa(tid, tname, body, params)));
          if (!store.get("automations", aid)) store.put("automations", Object.assign({ created_at: nowIso() }, job(aid, aname, trig, [whats(tid)], { once: false, active: false })));
        });
        if (!store.get("templates", "tpl_sys_risk")) store.put("templates", { id: "tpl_sys_risk", name: "System: Risk Centre alert (team)", channel: "email", category: "transactional", system: true, active: true, audience: "team", created_at: nowIso(),
          subject: "{{subject}}", preheader: "Detected by the Risk Centre. A person decides what to do.", body: "{{details}}\n\nThe CRM only detects and reports: nothing was changed on the account. Open the alert to review it.\n\n{{button:Open the Risk Centre|{{login_url}}}}" });
        s.defaults_version = 12; store.put("settings", s);
      }
      // Integrity on every start: no client without a lead, no lead without its client link
      store.all("clients").forEach(x => {
        let l = x.lead_id && store.get("leads", x.lead_id);
        if (!l) { l = store.all("leads").find(y => y.email === x.email && !y.client_id) || createLead(SYSTEM, { firstName: x.first_name, lastName: x.last_name, email: x.email, dialCode: x.dial_code, phone: x.phone, country: x.country, form: "client area", utm_source: "client-area" }, { source: "portal" }); x.lead_id = l.id; store.put("clients", x); }
        if (l.client_id !== x.id && !l.client_id) { l.client_id = x.id; store.put("leads", l); }
      });
    }

    return {
      portalUploadProblem, portalSubmitKyc, bannersView, saveBanners, bannerImage, channelAlert, channelOk, providerStatus, channelAlerts, resolveChannelAlert, takeChannelAlerts, academyMine, academySave, academyTeam,
      portalChat, portalChatUnread, portalChatSend, portalChatTeam, portalChatRate, chatAiContext, chatAiReply, listChats, getChat, chatTake, chatReply, chatHandBack, chatClose, chatSettingsView, saveChatSettings, chatHours,
      waSettingsView, saveWaSettings, portalPhoneOtpStart, portalPhoneOtpFailed, portalPhoneOtpVerify, waMode: () => waCfg().mode, waMayGo, waUtilityList, saveWaUtility, setWaReady: f => { waReady = typeof f === "function" ? f : () => !!f; },
      aiKycCfg, aiKycQueue, aiKycInput, aiKycStart, aiKycEvaluate, aiKycPlan, aiKycMarkApproved, aiKycMarkRedo, aiKycRecheck, aiKycView, saveAiKycSettings, aiKycUser: () => Object.assign({}, AI_USER),
      setAiReady: (f, info) => { aiReady = typeof f === "function" ? f : () => !!f; if (info) aiInfo = info; },
      logChatKey: (u, provider, what) => logSecurity(u, provider === "interakt" ? "whatsapp_key" : provider === "telegram" ? "telegram_token" : "chat_ai_key", null, { detail: `${provider === "claude" ? "Claude" : provider === "interakt" ? "Interakt WhatsApp" : provider === "telegram" ? "Telegram bot" : "Gemini"} ${provider === "telegram" ? "token" : "key"} ${what}` }),
      chatAiProvider: () => { const a = chatCfg().ai; return { provider: a.provider, model: a.provider === "claude" ? a.model_claude : a.model_gemini }; },
      meta, queue, listLeads, getLead, createLead, addLead, updateLead, changeStage, assignLeads, reassignPool, bulkStage, deleteLeads,
      logCall, addNote, createTask, completeTask, rescheduleTask, listTasks,
      sendMessage, markMessage, recordInbound, listMessages,
      report, listUsers, saveUser, setAvailability,
      listRules: rulesCrud.list, saveRule: rulesCrud.save, deleteRule: rulesCrud.remove,
      listTemplates: u => store.all("templates").sort((a, b) => String(a.name).localeCompare(String(b.name))), saveTemplate: tplCrud.save, deleteTemplate: tplCrud.remove,
      listAutomations: autoCrud.list, saveAutomation: autoCrud.save, deleteAutomation: autoCrud.remove,
      listNotifications, markRead, getSettings, siteConfig, siteAccountTypes, opsFeed, opsPing, opsItem, opsGate, reasonCatalog, allowSameTypeAccount, waUtilityTestPayload, qsBonusSplit, tgUpdate, tgFollowups, tgSendFailed, tgSetBot, saveTgSettings, tgView, tgCampaignPrepare, tgCampaignLinked, tgCampaignRevoke, tgBroadcast, tgPinPrepare, tgClick, tgCfg, riskRun, riskDigest, takeRiskMail, listRisk, getRiskAlert, reviewRisk, riskWithdrawal, riskWithdrawalView, riskOfClient, clientRisk, riskTrial, riskSettingsView, saveRiskSettings, canRisk, qsConfig, qsStart, qsResend, qsCodeFailed, qsVerify, qsCreate, qsSubmitKyc, qsStatus, qsAfterKyc, qsBonusIds, qsSettingsView, saveQsSettings, saveSettings, importLeads, exportLeads, listBatches, bulkReassign, findLeadsByList, mergeAllDuplicates,
      authLookup, authResult, changeOwnPassword, adminUserAction, totpBegin, totpEnable, totpDisable, totpCheck, listLogins, gate, checkPassword, exportAll, logSecurity,
      tick, ensureDefaults, SYSTEM, store,
      // sales
      submitDeposit, verifyDeposit, listDeposits, uploadFile, getFile, setChecklist, listPipeline, targets,
      listDnc, addDnc, removeDnc, listOptOuts, duplicateGroups, mergeLeads, listRecycle, recycleLeads,
      listConversations, getConversation, simulateInbound, unsubscribeLead, listCallsForReview, saveReview, listReviews, ackReview,
      heartbeat, setBreak, myStatus, liveBoard, dialInfo, recordCallEvent, setTarget,
      // marketing
      listCampaigns: campCrud.list, saveCampaign: campCrud.save, deleteCampaign, addSpend, importSpend, deleteSpend, listSpend,
      previewSegment, saveBroadcast, submitBroadcast, approveBroadcast, cancelBroadcast, listBroadcasts, getBroadcast,
      misSummary, systemEmail, previewTemplate,
      // optional journey: demo and company-funded account
      // client area and operations
      portalRegister, portalResendVerify, portalMt5PasswordPrepare, portalMt5PasswordDone, staffResendVerify, staffVerifyEmail, skipQueuedImportWelcome, portalVerifyEmail, portalAuthLookup, portalAuthResult, portalTotpCheck, portalForgot, portalReset, portalSetPassword, portalTotpBegin, portalTotpEnable, portalTotpDisable,
      portalMe, portalUpdateProfile, portalUploadKyc, portalGetFile, portalRequestAccount, portalRevealPassword, portalDeposit, portalWithdraw, portalTransfer, portalCancel, portalHistory,
      gatewayAttach, gatewayFailed, gatewayEvent, gatewayTick, gatewayPayments, portalGatewayReturn, portalTrack, depositOutcome,
      listClients, getClient, getClientFile, setClientStatus, listKyc, decideKyc, listAccountRequests, openAccount, rejectAccount, setAccountPassword, staffMt5PasswordPrepare, staffMt5PasswordDone, updateAccount, listPayments, decidePayment, importBalances, opsOverview,
      listLifecycle, markTradingStarted, listTradingAccounts,
      // MT5 Web API (the server reads MT5; these keep the state)
      mt5SyncPlan, mt5IngestAccounts, mt5IngestDeals, mt5IngestPositions, mt5SyncDone, mt5Alert, mt5LogCalls, mt5Status, listMt5Unlinked, mt5LinkAccount, mt5IgnoreUnlinked, mt5Reconcile,
      mt5OpResult, reopenNotInterested, dueReminders, reminderAction, listSpareLogins, mt5SparePrepare, mt5SpareDone, mt5SpareRemove, pwMailFor, pwMailDone, setFxAuto, fxInr, salesDemoPrepare, salesDemoSkip, mt5DemoLoginTaken, salesDemoDone, demoToCheck, demoActivityResult, demoFreeNow, demoFreed, listSalesDemos, takeQueuedMoney, mt5MoneyManualDone, depositBonusFor, bonusBackFor, bonusPool, bonusBackPlan, expireBonuses, listBonusCampaigns, saveBonusCampaign, scanBonusCampaign, listBonusClaims, approveBonusClaims, rejectBonusClaim, mt5MoneyRequest, mt5MoneyConfirmOtp, mt5MoneyResendOtp, mt5MoneyApprove, mt5MoneyReject, mt5MoneyRetry, listMoneyOps, mt5Money, mt5OpToCheck, mt5OpNotFound, mt5StuckCreations, mt5UsedLogins, mt5AutoDemo: () => mt5AutoDemo(), mt5AccountCreate, mt5Leverage, listMt5Ops,
      // IB / partner programme
      listIbPlans, saveIbPlan, ibPlanPreview, listMt5Groups, saveMt5Group, removeMt5Group, importMt5Groups, savePartnerRates, ibRun, ibRunDue, ibRunInfo, ibSettings, saveIbSettings, listPartners, getPartner, reviewPartnerDocs, decidePartner, updatePartner, ibReassignClient, ibClick, ibProcessDeals, ibTick, markChargeback,
      ibMonthReview, ibApprovePeriod, ibLineAction, ibAdjust, ibReport, uploadIbMaterial, listIbMaterials, deleteIbMaterial,
      portalIbApply, portalIbMe, portalIbDashboard, portalIbClients, portalIbSubs, portalIbCommissions, portalIbPayout, portalIbPayouts, portalIbMaterials, portalIbMaterialFile,
      setDemo, bonusEligibility, requestBonus, decideBonus, updateBonus, requestBonusWithdrawal, decideBonusWithdrawal, cancelBonus, listBonuses,
    };
  }

  /* ------------------------------------------------- default templates */
  const DEFAULT_TEMPLATES = [
    { id: "tpl_welcome_email", channel: "email", name: "Welcome email", subject: "{{first_name}}, thanks for your interest in Absel Global", body: "Hi {{first_name}},\n\nThanks for your interest in trading with {{company}}. Your account specialist will call you shortly from {{agent_phone}} to help you choose the right account.\n\nWant to get started now? Register here: {{register_url}}\n\nAbsel Global is a trading name of Absel Markets, licensed by the Financial Services Commission of Mauritius (GB25205423). Client funds are held in segregated accounts.\n\nKind regards,\nThe {{company}} team\n\nRisk warning: CFDs are leveraged products and carry a high risk of losing money." },
    { id: "tpl_wa_intro", channel: "whatsapp", name: "WhatsApp intro", wa_template_name: "absel_intro", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, this is {{agent_name}} from Absel Global. Thanks for your request. When is a good time for a quick 5-minute call to set up your account?" },
    { id: "tpl_wa_missed", channel: "whatsapp", name: "Missed call follow-up", wa_template_name: "absel_missed_call", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, {{agent_name}} from Absel Global here. I just tried to call you about your trading account. Reply with a good time and I'll call you back." },
    { id: "tpl_no_contact_email", channel: "email", name: "We couldn't reach you", subject: "We tried to reach you, {{first_name}}", body: "Hi {{first_name}},\n\nWe tried to call you about your Absel Global account but couldn't get through. Reply to this email with the best time to call, or message us on WhatsApp at {{whatsapp_number}}.\n\nYou can also register directly: {{register_url}}\n\n{{agent_name}}\n{{company}}" },
    { id: "tpl_registered_email", channel: "email", name: "Next step: verify and fund", subject: "Your account is ready, {{first_name}}: two quick steps left", body: "Hi {{first_name}},\n\nWelcome to {{company}}. To start trading:\n1. Upload your ID and proof of address in the client area: {{login_url}}\n2. Fund your account by card, bank wire, USDT or e-wallet. Absel charges 0% on deposits.\n\nAny questions? Reply here or WhatsApp me.\n\n{{agent_name}}" },
    { id: "tpl_funded_email", channel: "email", name: "Thank you for funding", subject: "You're all set, {{first_name}}", body: "Hi {{first_name}},\n\nYour deposit has been received and your account is ready to trade on MetaTrader 5. I'm here if you need help with the platform.\n\n{{agent_name}}\n{{company}}\n\nRisk warning: CFDs are leveraged products. You may lose more than your deposit." },
    { id: "tpl_reengage_email", channel: "email", name: "Re-engagement", subject: "Still thinking about trading, {{first_name}}?", body: "Hi {{first_name}},\n\nJust checking in. If you'd like to compare our STP and ECN accounts or try swap-free trading, I can walk you through it in a short call.\n\nRegister when you're ready: {{register_url}}\n\n{{agent_name}}" },
  ];
  const V2_TEMPLATES = [
    { id: "tpl_wa_docs", channel: "whatsapp", name: "KYC documents reminder", wa_template_name: "absel_kyc_reminder", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, {{agent_name}} from Absel Global. Your account is open. Upload your ID and proof of address in the client area so we can verify it: {{login_url}}. Need help? Reply here." },
    { id: "tpl_wa_deposit", channel: "whatsapp", name: "Ready to fund", wa_template_name: "absel_ready_to_fund", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, good news: your Absel Global account is verified. You can fund by card, bank wire, USDT, Skrill or Neteller with 0% deposit fees. Want me to guide you? {{agent_name}}" },
    { id: "tpl_promo_email", channel: "email", name: "Newsletter: why traders choose Absel", subject: "{{first_name}}, trade gold and forex with an FSC-licensed broker", body: "Hi {{first_name}},\n\nHere's why traders are moving to {{company}}:\n• Licensed by the FSC Mauritius (GB25205423), client funds segregated\n• ECN spreads from 0.2 pips, swap-free accounts available\n• 0% deposit fees: card, bank wire, USDT, Skrill, Neteller\n\nOpen your account in 3 minutes: {{register_url}}\nQuestions? Reply to this email or WhatsApp {{whatsapp_number}}.\n\nThe {{company}} team\n\nRisk warning: CFDs are leveraged products and carry a high risk of losing money.\nUnsubscribe: {{unsubscribe_url}}" },
    { id: "tpl_wa_promo", channel: "whatsapp", name: "Broadcast: account offer", wa_template_name: "absel_offer", wa_language: "en", wa_params: ["first_name"], body: "Hi {{first_name}}, Absel Global here. Open a swap-free or ECN account in 3 minutes and fund with 0% fees: {{register_url}}. Reply STOP to opt out." },
  ];
  const V2_AUTOMATIONS = [
    { id: "auto_kyc_reminder", name: "Registered 2 days, no KYC: remind and call", active: true, trigger: { type: "stage_stuck", stages: ["registered"], days: 2 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_docs" }, { type: "create_task", task_type: "call", title: "KYC pending: help upload documents", due_in_hours: 1 }] },
    { id: "auto_fund_nudge", name: "KYC approved 2 days, no deposit: nudge and call", active: true, trigger: { type: "stage_stuck", stages: ["kyc"], days: 2 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_deposit" }, { type: "create_task", task_type: "call", title: "Verified but not funded: help with first deposit", due_in_hours: 1 }] },
  ];
  const V3_TEMPLATES = [
    { id: "tpl_wa_demo", channel: "whatsapp", name: "Demo account details", wa_template_name: "absel_demo_access", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, {{agent_name}} from Absel Global. Your free demo account is ready, with virtual funds so you can practise on MetaTrader 5 with no risk. Your login details are in your email. Reply here and I'll walk you through your first trade." },
    { id: "tpl_wa_demo_nudge", channel: "whatsapp", name: "Demo not used yet", wa_template_name: "absel_demo_nudge", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, have you tried your demo account yet? It takes 5 minutes to place a first practice trade on gold or EUR/USD. Want me to show you on a quick call? {{agent_name}}" },
    { id: "tpl_bonus_email", channel: "email", name: "Your company-funded account", subject: "{{first_name}}, your funded trading account is ready", body: "Hi {{first_name}},\n\n{{company}} has credited a starter balance to the trading account in your name, so you can trade live markets without depositing first.\n\nHow it works:\n• The starter balance itself can't be withdrawn.\n• Profit you make can be withdrawn after you meet the trading requirement, up to the limit in your terms.\n• The starter balance expires after the period in your terms.\n\nWhen you're ready to trade with your own funds, your agent will help you make your first deposit: {{login_url}}\n\n{{agent_name}}\n{{company}}\n\nRisk warning: CFDs are leveraged products and carry a high risk of losing money." },
    { id: "tpl_wa_bonus_expiring", channel: "whatsapp", name: "Funded account expiring", wa_template_name: "absel_bonus_expiring", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, your company-funded trading balance expires in a few days. Keep the momentum: fund your own account and keep trading with no interruption. Can I call you to set it up? {{agent_name}}" },
    { id: "tpl_wa_bonus_ended", channel: "whatsapp", name: "Funded account ended", wa_template_name: "absel_bonus_ended", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, your company-funded trading period has ended. You've had a real taste of live trading. Ready to continue with your own account? Deposits are 0% fee. {{agent_name}}" },
  ];
  const V3_AUTOMATIONS = [
    { id: "auto_demo_given", name: "Demo given: send details and book walkthrough", active: true, trigger: { type: "demo_given" }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_demo" }, { type: "create_task", task_type: "call", title: "Demo walkthrough: first practice trade", due_in_hours: 24 }] },
    { id: "auto_demo_idle", name: "Demo not traded in 2 days: nudge and call", active: true, trigger: { type: "demo_idle", days: 2 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_demo_nudge" }, { type: "create_task", task_type: "call", title: "Demo not used: help place first trade", due_in_hours: 2 }] },
    { id: "auto_bonus_credited", name: "Funded account credited: welcome and first-trade call", active: true, trigger: { type: "bonus_credited" }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_bonus_email" }, { type: "create_task", task_type: "call", title: "Funded account live: first trade together", due_in_hours: 4 }] },
    { id: "auto_bonus_expiring", name: "Funded account expires in 5 days: ask for deposit", active: true, trigger: { type: "bonus_expiring", days: 5 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_bonus_expiring" }, { type: "create_task", task_type: "call", title: "Funded account expiring: ask for own deposit", due_in_hours: 2 }] },
    { id: "auto_bonus_ended", name: "Funded account ended: convert to own deposit", active: true, trigger: { type: "bonus_ended" }, conditions: {}, delay_minutes: 60, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_bonus_ended" }, { type: "create_task", task_type: "call", title: "Funded account ended: convert to deposit", due_in_hours: 24 }] },
  ];
  const rebrand = t => String(t || "").replace(/Absel Markets is licensed by the Financial Services Commission of Mauritius \(GB25205423\)/g, "Absel Global is a trading name of Absel Markets, licensed by the Financial Services Commission of Mauritius (GB25205423)").replace(/Absel Markets(?!, licensed)/g, "Absel Global");
  const V4_TEMPLATES = [
    { id: "tpl_portal_account", channel: "email", name: "Client area: account opened", subject: "Your {{account_type}} account is ready, {{first_name}}", body: "Hi {{first_name}},\n\nYour {{account_type}} account is open.\n\nMT5 login: {{login}}\nServer: {{server}}\n\nFor your security, your password is shown once in the client area: {{login_url}}\nDownload MetaTrader 5 from the client area and sign in with these details.\n\nNeed help? Reply to this email or WhatsApp {{whatsapp_number}}.\n\nThe {{company}} team\n\nRisk warning: CFDs are leveraged products and carry a high risk of losing money." },
    { id: "tpl_portal_deposit", channel: "email", name: "Client area: deposit received", subject: "Deposit received: {{amount}}", body: "Hi {{first_name}},\n\nWe received your deposit of {{amount}} ({{method}}) and credited it to account {{account}}. Reference: {{reference}}.\n\nYou can see all your transactions in the client area: {{login_url}}\n\nThe {{company}} team" },
    { id: "tpl_portal_withdrawal", channel: "email", name: "Client area: withdrawal paid", subject: "Withdrawal sent: {{amount}}", body: "Hi {{first_name}},\n\nYour withdrawal of {{amount}} from account {{account}} has been sent by {{method}}. Reference: {{reference}}. Depending on your bank or wallet it can take 1–3 business days to arrive.\n\nThe {{company}} team" },
    { id: "tpl_portal_transfer", channel: "email", name: "Client area: transfer done", subject: "Transfer done: {{amount}}", body: "Hi {{first_name}},\n\nYour transfer of {{amount}} ({{reference}}) between your accounts is done.\n\nThe {{company}} team" },
    { id: "tpl_portal_kyc_ok", channel: "email", name: "Client area: documents approved", subject: "You're verified, {{first_name}}", body: "Hi {{first_name}},\n\nYour documents are approved. You can now open a live account and make your first deposit in the client area: {{login_url}}\n\n{{agent_name}}\n{{company}}" },
    { id: "tpl_portal_kyc_fix", channel: "email", name: "Client area: documents need attention", subject: "Action needed: your documents", body: "Hi {{first_name}},\n\nWe couldn't approve your documents: {{reason}}\n\nPlease upload new ones in the client area: {{login_url}}\n\n{{agent_name}}\n{{company}}" },
    { id: "tpl_portal_restricted", channel: "email", name: "Client area: account restricted or closed", subject: "About your account", body: "Hi {{first_name}},\n\n{{reason}}\n\nThe {{company}} team" },
    { id: "tpl_portal_declined", channel: "email", name: "Client area: request declined", subject: "About your request", body: "Hi {{first_name}},\n\nWe couldn't complete your request ({{reference}}): {{reason}}\n\nReply to this email or contact your account manager if you have questions.\n\nThe {{company}} team" },
  ];
  // Version 6: IB / partner programme emails (to the IB: never a referred client's details)
  const V6_TEMPLATES = [
    { id: "tpl_ib_received", channel: "email", name: "Partner: application received", subject: "We received your partner application, {{first_name}}", body: "Hi {{first_name}},\n\nThank you for applying to the Absel Global partner programme. Our partnerships team reviews applications within 2 business days. If you applied as a company, please upload the company documents in the client area under Partner.\n\nThe {{company}} team" },
    { id: "tpl_ib_approved", channel: "email", name: "Partner: approved", subject: "Welcome to the Absel Global partner programme", body: "Hi {{first_name}},\n\nYour partner application is approved. Your partner code is {{code}}.\n\nYour link: {{link}}\n\nShare it with the people you introduce. When they register with it, they are linked to you. Your links, clients, commission and payouts are in the client area under Partner: {{login_url}}\n\nThe {{company}} partnerships team" },
    { id: "tpl_ib_rejected", channel: "email", name: "Partner: not approved", subject: "Your partner application", body: "Hi {{first_name}},\n\nThank you for applying to the Absel Global partner programme. We can't approve your application at this time.\n\nReason: {{reason}}\n\nYou can apply again from the client area once this is resolved.\n\nThe {{company}} partnerships team" },
    { id: "tpl_ib_referral", channel: "email", name: "Partner: new referral signed up", subject: "A new client registered with your partner code", body: "Hi {{first_name}},\n\nA new client just registered with your partner code {{code}}. You can follow their progress (masked, for their privacy) in the client area under Partner → Clients: {{login_url}}\n\nThe {{company}} partnerships team" },
    { id: "tpl_ib_statement", channel: "email", name: "Partner: monthly statement ready", subject: "Your partner statement for {{period}} is ready", body: "Hi {{first_name}},\n\nYour commission statement for {{period}} has been approved: {{amount}}. You can see it under Partner → Commissions and request a payout under Partner → Payouts: {{login_url}}\n\nThe {{company}} partnerships team" },
    { id: "tpl_ib_payout", channel: "email", name: "Partner: payout paid", subject: "Your partner payout {{reference}} was paid", body: "Hi {{first_name}},\n\nYour partner payout {{reference}} of {{amount}} was paid ({{method}}).\n\nThe {{company}} partnerships team" },
    { id: "tpl_ib_reassigned", channel: "email", name: "Partner: client moved", subject: "A change to your referred clients", body: "Hi {{first_name}},\n\n{{reason}}\n\nIf you have questions, reply to this email.\n\nThe {{company}} partnerships team" },
  ];
  // Version 7. The layout's footer now adds the legal line, risk warning and unsubscribe link, so they come out of the bodies.
  const stripFooter = b => String(b || "").replace(/\n*Absel Global is a trading name of Absel Markets, licensed by the Financial Services Commission of Mauritius \(GB25205423\)\. Client funds are held in segregated accounts\./g, "").replace(/\n*Risk warning: CFDs are leveraged products[^\n]*/g, "").replace(/\n*Unsubscribe: \{\{unsubscribe_url\}\}/g, "").trim();
  const SYSTEM_REQUIRED = { tpl_sys_verify: "verify_url", tpl_sys_reset: "reset_url", tpl_sys_qs_code: "code" };
  const V7_REWORDED = {
    tpl_wa_demo: "Hi {{first_name}}, {{agent_name}} from Absel Global. Your free demo account is ready, with virtual funds so you can practise on MetaTrader 5 with no risk. Your login and server are in the email we just sent you, and I'll give you your password. Reply here and I'll walk you through your first trade.",
    tpl_portal_deposit: "Hi {{first_name}},\n\nYour deposit of {{amount}} ({{method}}) has been approved and added to your account {{account}}. Reference: {{reference}}.\n\nYou can see all your transactions in the client area: {{login_url}}\n\nThe {{company}} team",
  };
  const V7_CATEGORIES = { tpl_welcome_email: "marketing", tpl_wa_intro: "marketing", tpl_wa_missed: "marketing", tpl_no_contact_email: "marketing", tpl_registered_email: "transactional", tpl_funded_email: "transactional", tpl_reengage_email: "marketing", tpl_wa_docs: "transactional", tpl_wa_deposit: "marketing", tpl_promo_email: "marketing", tpl_wa_promo: "marketing", tpl_wa_demo: "transactional", tpl_wa_demo_nudge: "marketing", tpl_bonus_email: "transactional", tpl_wa_bonus_expiring: "transactional", tpl_wa_bonus_ended: "marketing", tpl_portal_account: "transactional", tpl_portal_deposit: "transactional", tpl_portal_withdrawal: "transactional", tpl_portal_transfer: "transactional", tpl_portal_kyc_ok: "transactional", tpl_portal_kyc_fix: "transactional", tpl_portal_declined: "transactional", tpl_ib_received: "transactional", tpl_ib_approved: "transactional", tpl_ib_rejected: "transactional", tpl_ib_referral: "transactional", tpl_ib_statement: "transactional", tpl_ib_payout: "transactional", tpl_ib_reassigned: "transactional", tpl_portal_finish: "transactional", tpl_wa_portal_finish: "transactional", tpl_first_trade: "marketing", tpl_dormant: "marketing" };
  const tx = (id, name, subject, preheader, body, category = "transactional") => ({ id, channel: "email", name, subject, preheader, body, category });
  const JOINING_WA_TEXT = "Hi {{first_name}}, {{amount}} has been added to your account {{login}} as part of your account opening. This amount is non-withdrawable. Full terms are in the email we sent you. - Absel Global Team";
  const FTD_WA_TEXT = "Hi {{first_name}}, {{amount}} has been added to your account {{login}} with your first deposit of {{deposit_amount}}. This amount is non-withdrawable. Full terms are in the email we sent you. - Absel Global Team";
  const DEP_WA_TEXT = "Hi {{first_name}}, {{amount}} has been added to your account {{login}} with your deposit of {{deposit_amount}}. This amount is non-withdrawable. Full terms are in the email we sent you. - Absel Global Team";
  const wa = (id, name, body, wa_params, category = "transactional") => ({ id, channel: "whatsapp", name, wa_template_name: "", wa_language: "en", wa_params, body, category, wa_meta_required: true, wa_header_type: "none", wa_header_text: "", wa_header_image_url: "", wa_footer_text: "Absel Global · FSC licensed", wa_buttons: [] });
  // Bonus emails (Marketing → Bonus campaigns). {{amount}} credit, {{login}} MT5 account, {{campaign}}, {{deposit_amount}}, {{percent}}
  const V8_TEMPLATES = [
    tx("tpl_bonus_joining", "Bonus: joining bonus credited", "Your {{amount}} joining bonus is on account {{login}}", "Trading credit to start with, on us.", "Hi {{first_name}},\n\nWelcome to {{company}}. We've added a joining bonus of {{amount}} trading credit to your MT5 account {{login}} ({{campaign}}).\n\nYou can use it for trading right away. Bonus credit can't be withdrawn.\n\n{{button:Open the client area|{{login_url}}}}\n\nThe {{company}} team"),
    tx("tpl_bonus_ftd", "Bonus: first deposit bonus credited", "Your {{amount}} first deposit bonus is on account {{login}}", "{{percent}}% of your first deposit, as trading credit.", "Hi {{first_name}},\n\nThank you for your first deposit of {{deposit_amount}}. We've added a {{percent}}% bonus of {{amount}} trading credit to your MT5 account {{login}} ({{campaign}}).\n\nBonus credit can be used for trading but can't be withdrawn. When you withdraw, the same amount of bonus credit is removed.\n\n{{button:Open the client area|{{login_url}}}}\n\nThe {{company}} team"),
    tx("tpl_bonus_deposit", "Bonus: deposit bonus credited", "Your {{amount}} deposit bonus is on account {{login}}", "{{percent}}% of your deposit, as trading credit.", "Hi {{first_name}},\n\nThank you for your deposit of {{deposit_amount}}. We've added a {{percent}}% bonus of {{amount}} trading credit to your MT5 account {{login}} ({{campaign}}).\n\nBonus credit can be used for trading but can't be withdrawn. When you withdraw, the same amount of bonus credit is removed.\n\n{{button:Open the client area|{{login_url}}}}\n\nThe {{company}} team"),
    tx("tpl_bonus_back", "Bonus: credit taken back on withdrawal", "Bonus credit adjusted on account {{login}}", "{{amount}} bonus credit removed with your withdrawal.", "Hi {{first_name}},\n\nWith your withdrawal {{reference}}, {{amount}} of bonus credit was removed from your MT5 account {{login}}, as set out in the bonus terms. Your own money isn't affected.\n\nQuestions? Just reply to this email.\n\nThe {{company}} team"),
  ];
  const V7_TEMPLATES = [
    tx("tpl_demo_ready", "Your demo account is ready", "Your demo account is ready, {{first_name}}", "Your login and server for practice trading.", "Hi {{first_name}},\n\nYour free demo account is ready, with virtual funds so you can practise on MetaTrader 5 with no risk.\n\nMT5 login: {{demo_login}}\nServer: {{demo_server}}\n\nYour password was given to you by your account manager. You can also reset it from MetaTrader 5.\n\n{{button:Download MetaTrader 5|{{download_url}}}}\n\nReply here and I'll walk you through your first practice trade.\n\n{{agent_name}}\n{{company}}"),
    tx("tpl_demo_nudge_email", "Have you tried your demo yet?", "Have you tried your demo yet, {{first_name}}?", "A first practice trade takes about 5 minutes.", "Hi {{first_name}},\n\nYour demo account is ready when you are. A first practice trade on gold or EUR/USD takes about 5 minutes, with virtual funds and no risk.\n\nMT5 login: {{demo_login}}\nServer: {{demo_server}}\n\nWant me to show you on a quick call? Reply with a good time.\n\n{{agent_name}}\n{{company}}", "marketing"),
    tx("tpl_docs_received", "We've received your documents", "We've received your documents, {{first_name}}", "Our team is reviewing them now.", "Hi {{first_name}},\n\nThanks. We've received your documents and our team is reviewing them. We'll email you as soon as they've been checked.\n\nYou can follow the status in the client area: {{login_url}}\n\nThe {{company}} team"),
    tx("tpl_kyc_upload_email", "Upload your documents", "{{first_name}}, upload your documents to continue", "Two documents and about 2 minutes.", "Hi {{first_name}},\n\nTo verify your account we need two documents:\n• a photo of your ID or passport\n• a proof of address from the last 3 months\n\n{{button:Upload my documents|{{login_url}}}}\n\nNeed a hand? Reply here and I'll help.\n\n{{agent_name}}\n{{company}}"),
    tx("tpl_account_requested", "We're opening your account", "We're opening your {{account_type}} account, {{first_name}}", "We'll email your login as soon as it's open.", "Hi {{first_name}},\n\nWe've received your request for a {{account_type}} account and we're opening it now. We'll email your MT5 login as soon as it's ready.\n\nThe {{company}} team"),
    tx("tpl_fund_email", "Fund your account", "{{first_name}}, your account is verified: fund it when you're ready", "Card, bank wire, USDT or e-wallet, with 0% deposit fees.", "Hi {{first_name}},\n\nGood news: your account is verified. You can fund it by card, bank wire, USDT or e-wallet, and Absel charges 0% on deposits.\n\n{{button:Make a deposit|{{retry_url}}}}\n\nWant me to guide you? Reply here.\n\n{{agent_name}}\n{{company}}", "marketing"),
    tx("tpl_deposit_review", "We've received your deposit request", "We've received your deposit request: {{amount}}", "It's being reviewed by our team.", "Hi {{first_name}},\n\nWe've received your deposit request of {{amount}} ({{method}}). Reference: {{reference}}. It's being reviewed by our team, and we'll email you once it's approved and added to your account.\n\nYou can follow it in the client area: {{login_url}}\n\nThe {{company}} team"),
    tx("tpl_card_failed", "Your card payment didn't go through", "Your card payment didn't go through", "You can try again, or choose another method.", "Hi {{first_name}},\n\nYour card payment of {{amount}} didn't go through, so nothing was added to your account. Reference: {{reference}}.\n\nYou can try again, or use another method: bank wire, USDT or e-wallet.\n\n{{button:Try again|{{retry_url}}}}\n\nNeed help? Reply here.\n\nThe {{company}} team"),
    tx("tpl_withdrawal_received", "We've received your withdrawal request", "We've received your withdrawal request: {{amount}}", "It's being reviewed by our team.", "Hi {{first_name}},\n\nWe've received your request to withdraw {{amount}} from account {{account}} by {{method}}. Reference: {{reference}}. Our team is reviewing it, and we'll email you when it's been sent.\n\nIf this wasn't you, contact us straight away.\n\nThe {{company}} team"),
    tx("tpl_bonus_expiring_email", "Funded account expiring", "{{first_name}}, your company-funded balance ends on {{bonus_expiry_date}}", "What happens next, and how to keep trading.", "Hi {{first_name}},\n\nYour company-funded trading balance ends on {{bonus_expiry_date}}. To keep trading after that, you can fund your own account: {{login_url}}\n\nReply here if you'd like help setting it up.\n\n{{agent_name}}\n{{company}}"),
    tx("tpl_bonus_ended_email", "Funded account ended", "{{first_name}}, your company-funded period has ended", "Continue with your own account whenever you're ready.", "Hi {{first_name}},\n\nYour company-funded trading period has ended. If you'd like to continue, you can fund your own account with 0% deposit fees: {{login_url}}\n\nReply here with any questions.\n\n{{agent_name}}\n{{company}}", "marketing"),
    tx("tpl_security_password", "Your password was changed", "Your {{company}} password was changed", "If this wasn't you, contact us straight away.", "Hi {{first_name}},\n\nThe password for your client area was just changed.\n\nIf this was you, there's nothing more to do. If it wasn't you, contact us straight away: reply to this email or WhatsApp {{whatsapp_number}}.\n\nThe {{company}} team"),
    tx("tpl_security_2fa", "Two-step login changed", "Two-step login was turned {{two_factor_status}}", "If this wasn't you, contact us straight away.", "Hi {{first_name}},\n\nTwo-step login for your client area was just turned {{two_factor_status}}.\n\nIf this was you, there's nothing more to do. If it wasn't you, contact us straight away: reply to this email or WhatsApp {{whatsapp_number}}.\n\nThe {{company}} team"),
    Object.assign(tx("tpl_sys_verify", "System: confirm your email", "Confirm your email for {{company}}", "Confirm your email to open your trading account.", "Hi {{first_name}},\n\nWelcome to {{company}}. Confirm your email to open your trading account:\n\n{{button:Confirm my email|{{verify_url}}}}\n\nThe link works for 48 hours. If you didn't sign up, ignore this email.\n\nThe {{company}} team"), { system: true }),
    Object.assign(tx("tpl_sys_reset", "System: reset your password", "Reset your {{company}} password", "This link works for 1 hour.", "Hi {{first_name}},\n\nSomeone asked to reset the password for your {{company}} client area. To choose a new password, open:\n\n{{button:Choose a new password|{{reset_url}}}}\n\nThe link works for 1 hour. If it wasn't you, ignore this email; your password stays the same.\n\nThe {{company}} team"), { system: true }),
    Object.assign(tx("tpl_sys_digest", "System: staff daily digest", "{{company}} CRM · {{date}}: {{leads}} leads, {{ftds}} FTDs", "Yesterday's summary.", "{{digest}}"), { system: true, audience: "staff" }),
    wa("tpl_wa_kyc_ok", "You're verified (WhatsApp)", "Hi {{first_name}}, you're verified. Your documents are approved, and you can now open a live account and make your first deposit in the client area. {{agent_name}}", ["first_name", "agent_name"]),
    wa("tpl_wa_kyc_fix", "Your documents need attention (WhatsApp)", "Hi {{first_name}}, we couldn't approve your documents: {{reason}}. Please upload new ones in the client area. {{agent_name}}", ["first_name", "reason", "agent_name"]),
    wa("tpl_wa_account_ready", "Your account is ready (WhatsApp)", "Hi {{first_name}}, your {{account_type}} account is open. MT5 login: {{login}}. Your password is shown once in the client area, so please sign in there to get it.", ["first_name", "account_type", "login"]),
    wa("tpl_wa_declined", "Request declined (WhatsApp)", "Hi {{first_name}}, we couldn't complete your request ({{reference}}): {{reason}}. Reply here if you have questions.", ["first_name", "reference", "reason"]),
    wa("tpl_wa_card_failed", "Card payment didn't go through (WhatsApp)", "Hi {{first_name}}, your card payment of {{amount}} didn't go through, so nothing was added to your account. You can try again or use another method here: {{retry_url}}", ["first_name", "amount", "retry_url"]),
    wa("tpl_wa_deposit_ok", "Deposit approved (WhatsApp)", "Hi {{first_name}}, your deposit of {{amount}} has been approved and added to your account {{account}}. Reference: {{reference}}.", ["first_name", "amount", "account", "reference"]),
    wa("tpl_wa_withdrawal_paid", "Withdrawal sent (WhatsApp)", "Hi {{first_name}}, your withdrawal of {{amount}} from account {{account}} has been sent by {{method}}. Reference: {{reference}}. It can take 1–3 business days to arrive.", ["first_name", "amount", "account", "method", "reference"]),
    wa("tpl_wa_first_trade", "First trade help (WhatsApp)", "Hi {{first_name}}, your account is funded and ready. Want me to walk you through MetaTrader 5 and your first trade on a short call? {{agent_name}}", ["first_name", "agent_name"], "marketing"),
    wa("tpl_wa_bonus_credited", "Company-funded account credited (WhatsApp)", "Hi {{first_name}}, your company-funded trading balance is ready. Your email has the terms. Want me to help you with your first trade? {{agent_name}}", ["first_name", "agent_name"]),
    wa("tpl_wa_dormant", "Dormant client (WhatsApp)", "Hi {{first_name}}, it's been a while since your last trade. Your account is still open, and I'm happy to share this week's market outlook. Reply STOP to opt out. {{agent_name}}", ["first_name", "agent_name"], "marketing"),
  ];
  const job = (id, name, type, actions, extra = {}) => Object.assign({ id, name, active: true, trigger: Object.assign({ type }, extra.trigger), conditions: {}, delay_minutes: extra.delay || 0, once_per_lead: extra.once !== false, actions }, extra.active === false ? { active: false } : {});
  const mail = (template_id, more) => Object.assign({ type: "send_email", template_id }, more), whats = (template_id, fallback_email_id) => Object.assign({ type: "send_whatsapp", template_id }, fallback_email_id ? { fallback_email_id } : {});
  const V7_AUTOMATIONS = [
    job("auto_demo_idle_email", "Demo not traded in 2 days: email", "demo_idle", [mail("tpl_demo_nudge_email")], { trigger: { days: 2 } }),
    job("auto_docs_received", "Documents uploaded: confirm receipt", "documents_uploaded", [mail("tpl_docs_received")], { once: false }),
    job("auto_kyc_upload_email", "Registered 2 days, no KYC: email", "stage_stuck", [mail("tpl_kyc_upload_email")], { trigger: { stages: ["registered"], days: 2 } }),
    job("auto_wa_kyc_ok", "KYC approved: WhatsApp", "kyc_approved", [whats("tpl_wa_kyc_ok")]),
    job("auto_wa_kyc_fix", "KYC needs attention: WhatsApp", "kyc_rejected", [whats("tpl_wa_kyc_fix")], { once: false }),
    job("auto_account_requested", "Account request received: confirm", "account_requested", [mail("tpl_account_requested")], { once: false }),
    job("auto_wa_account_ready", "Live account opened: WhatsApp", "account_opened", [whats("tpl_wa_account_ready")], { once: false }),
    job("auto_wa_declined", "Request declined: WhatsApp (optional)", "request_declined", [whats("tpl_wa_declined")], { once: false, active: false }),
    job("auto_fund_email", "Verified 2 days, no deposit: email", "stage_stuck", [mail("tpl_fund_email")], { trigger: { stages: ["kyc"], days: 2 } }),
    job("auto_deposit_review", "Deposit submitted: being reviewed", "deposit_submitted", [mail("tpl_deposit_review")], { once: false }),
    job("auto_card_failed", "Card payment failed: try again", "card_payment_failed", [mail("tpl_card_failed"), whats("tpl_wa_card_failed")], { once: false, delay: 30 }),
    job("auto_wa_deposit_ok", "Deposit completed: WhatsApp", "deposit_received", [whats("tpl_wa_deposit_ok")], { once: false }),
    job("auto_withdrawal_received", "Withdrawal requested: confirm", "withdrawal_requested", [mail("tpl_withdrawal_received")], { once: false }),
    job("auto_wa_withdrawal_paid", "Withdrawal paid: WhatsApp", "withdrawal_paid", [whats("tpl_wa_withdrawal_paid")], { once: false }),
    job("auto_wa_first_trade", "Funded 3 days, not trading: WhatsApp", "funded_not_trading", [whats("tpl_wa_first_trade", "tpl_first_trade")], { trigger: { days: 3 } }),
    job("auto_wa_bonus_credited", "Funded account credited: WhatsApp", "bonus_credited", [whats("tpl_wa_bonus_credited")]),
    job("auto_bonus_expiring_email", "Funded account expires in 5 days: email", "bonus_expiring", [mail("tpl_bonus_expiring_email")], { trigger: { days: 5 } }),
    job("auto_bonus_ended_email", "Funded account ended: email", "bonus_ended", [mail("tpl_bonus_ended_email")], { delay: 60 }),
    job("auto_wa_dormant", "Dormant client: WhatsApp", "client_dormant", [whats("tpl_wa_dormant")], { trigger: { days: 30 } }),
    job("auto_security_password", "Password changed: security email", "password_changed", [mail("tpl_security_password")], { once: false }),
    job("auto_security_2fa", "Two-step login changed: security email", "2fa_changed", [mail("tpl_security_2fa")], { once: false }),
  ];
  const DEFAULT_IB_PLAN = { id: "PL_standard", name: "Standard", active: true,
    rates: [{ account_type: "*", symbol_group: "forex", per_lot: 5 }, { account_type: "*", symbol_group: "metals", per_lot: 6 }, { account_type: "*", symbol_group: "indices", per_lot: 3 }, { account_type: "*", symbol_group: "energy", per_lot: 4 }, { account_type: "*", symbol_group: "crypto", per_lot: 2 }, { account_type: "*", symbol_group: "other", per_lot: 2 }],
    override_per_lot: [{ symbol_group: "forex", per_lot: 1 }, { symbol_group: "metals", per_lot: 1 }, { symbol_group: "indices", per_lot: 0.5 }, { symbol_group: "energy", per_lot: 0.5 }, { symbol_group: "crypto", per_lot: 0.5 }, { symbol_group: "other", per_lot: 0.5 }],
    cpa: { enabled: false, amount: 200, min_deposit: 200, min_lots: 1, within_days: 30 }, min_hold_seconds: 120, holdback_days: 30 };
  const V5_TEMPLATES = [
    { id: "tpl_portal_finish", channel: "email", name: "Finish your registration", subject: "{{first_name}}, one step left to open your account", body: "Hi {{first_name}},\n\nThanks for signing up with {{company}}. To open your live trading account, confirm your email and upload two documents in the client area:\n• a photo of your ID or passport\n• a proof of address from the last 3 months\n\nIt takes about 2 minutes: {{login_url}}\n\nNeed help? Reply here or WhatsApp {{whatsapp_number}}.\n\n{{agent_name}}\n{{company}}" },
    { id: "tpl_wa_portal_finish", channel: "whatsapp", name: "Finish registration (WhatsApp)", wa_template_name: "absel_finish_registration", wa_language: "en", wa_params: ["first_name", "agent_name"], body: "Hi {{first_name}}, {{agent_name}} from Absel Global. You're almost there: upload your ID and proof of address in the client area to open your live account. Want me to guide you? Reply here." },
    { id: "tpl_first_trade", channel: "email", name: "Ready for your first trade?", subject: "{{first_name}}, your account is funded: let's place your first trade", body: "Hi {{first_name}},\n\nYour account is funded and ready. If you'd like, I can walk you through MetaTrader 5 and your first trade on a short call: choosing a market, setting your size, and using stop-loss to manage risk.\n\nReply with a good time, or WhatsApp {{whatsapp_number}}.\n\n{{agent_name}}\n{{company}}\n\nRisk warning: CFDs are leveraged products and carry a high risk of losing money." },
    { id: "tpl_dormant", channel: "email", name: "Dormant client re-engagement", subject: "{{first_name}}, what's new at {{company}}", body: "Hi {{first_name}},\n\nIt's been a while since your last trade. Your account is still open, and I'm happy to share this week's market outlook or help with anything on the platform.\n\nClient area: {{login_url}}\n\n{{agent_name}}\n{{company}}\n\nRisk warning: CFDs are leveraged products and carry a high risk of losing money.\nUnsubscribe: {{unsubscribe_url}}" },
  ];
  const V5_AUTOMATIONS = [
    { id: "auto_portal_signup", name: "Client-area sign-up: welcome call", active: true, trigger: { type: "client_registered" }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "create_task", task_type: "call", title: "New client-area sign-up: welcome call, help with documents", due_in_hours: 0 }, { type: "notify_owner", text: "{{full_name}} signed up in the client area. Call now while they're online" }] },
    { id: "auto_reg_incomplete", name: "Registration incomplete after 24 hours: remind and call", active: true, trigger: { type: "registration_incomplete", hours: 24 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_portal_finish" }, { type: "send_whatsapp", template_id: "tpl_wa_portal_finish" }, { type: "create_task", task_type: "call", title: "Registration incomplete: help finish email and documents", due_in_hours: 1 }] },
    { id: "auto_kyc_rejected", name: "KYC needs attention: help the client", active: true, trigger: { type: "kyc_rejected" }, conditions: {}, delay_minutes: 0, once_per_lead: false, actions: [{ type: "create_task", task_type: "call", title: "KYC not accepted: help upload new documents", due_in_hours: 1 }] },
    { id: "auto_kyc_approved", name: "KYC approved: open account and first deposit", active: true, trigger: { type: "kyc_approved" }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "create_task", task_type: "call", title: "KYC approved: help open the account and make the first deposit", due_in_hours: 1 }] },
    { id: "auto_funded_idle", name: "Funded 3 days, not trading: first-trade help", active: true, trigger: { type: "funded_not_trading", days: 3 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_first_trade" }, { type: "create_task", task_type: "call", title: "Funded but not trading: book a platform walkthrough", due_in_hours: 2 }] },
    { id: "auto_dormant", name: "Dormant client: re-engage", active: true, trigger: { type: "client_dormant", days: 30 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_dormant" }, { type: "create_task", task_type: "call", title: "Dormant client: check in and share market ideas", due_in_hours: 24 }] },
  ];
  const DEFAULT_AUTOMATIONS = [
    { id: "auto_welcome", name: "Welcome email on new lead", active: true, trigger: { type: "lead_created" }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_welcome_email" }] },
    { id: "auto_wa_intro", name: "WhatsApp intro from assigned agent", active: true, trigger: { type: "lead_assigned" }, conditions: { stages: ["new"] }, delay_minutes: 2, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_intro" }] },
    { id: "auto_missed", name: "WhatsApp after unanswered call", active: true, trigger: { type: "call_logged", outcomes: ["no_answer", "busy", "switched_off", "voicemail"] }, conditions: {}, delay_minutes: 5, once_per_lead: true, actions: [{ type: "send_whatsapp", template_id: "tpl_wa_missed" }] },
    { id: "auto_nocontact", name: "No contact after 24 hours", active: true, trigger: { type: "no_contact", hours: 24 }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_no_contact_email" }, { type: "create_task", task_type: "call", title: "Urgent: no contact yet", due_in_hours: 0 }, { type: "notify_managers", text: "{{full_name}} has not been reached in 24 hours" }] },
    { id: "auto_registered", name: "Registered: push to verify and fund", active: true, trigger: { type: "stage_changed", stages: ["registered"] }, conditions: {}, delay_minutes: 10, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_registered_email" }, { type: "create_task", task_type: "call", title: "Help client complete KYC and fund", due_in_hours: 24 }] },
    { id: "auto_funded", name: "Thank-you on first deposit", active: true, trigger: { type: "stage_changed", stages: ["funded"] }, conditions: {}, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_funded_email" }, { type: "notify_managers", text: "New FTD: {{full_name}}" }] },
    { id: "auto_inactive", name: "Re-engage after 7 quiet days", active: true, trigger: { type: "inactive", days: 7 }, conditions: { stages: ["contacted", "qualified", "registered", "kyc"] }, delay_minutes: 0, once_per_lead: true, actions: [{ type: "send_email", template_id: "tpl_reengage_email" }, { type: "create_task", task_type: "call", title: "Re-engage quiet lead", due_in_hours: 2 }] },
  ];

  return { createCRM, createMemoryStore, CrmError, totpCode, totpVerify, base32Encode, STAGES, OUTCOMES, QA_FIELDS, TRIGGERS, TEMPLATE_VARS, ROLES, COLLECTIONS, CHECKLIST };
});
