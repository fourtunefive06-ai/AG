// Delivery health: provider failures after sending (Interakt / Meta / email) alert admin + operations.
// Memory store only: nothing is sent and no database is touched.
//   node tools/channel-alerts-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");

let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };
const store = createMemoryStore(); store.transaction = fn => fn(); let clock = Date.parse("2027-01-01T10:00:00Z");
const crm = createCRM({ store, now: () => new Date(clock), hashPassword: p => "h:" + p, verifyPassword: (p, h) => h === "h:" + p, hashToken: t => "t:" + t, random: n => new Uint8Array(n).map((_, i) => (i * 37 + 11) % 256), onQueue: () => {}, mt5Mode: () => "manual" });
crm.ensureDefaults();
const mk = (name, role) => Object.assign({ role }, crm.saveUser(crm.SYSTEM, { name, username: name.toLowerCase(), password: "Zebra-Mango-7741", role, email: name.toLowerCase() + "@example.test", accepts_leads: false }));
const admin = mk("Admin", "admin"), ops = mk("Opsy", "operations"), agent = mk("Agent", "agent");
const bell = u => store.all("notifications").filter(n => n.user_id === u.id && n.kind === "alert");
let n = 0; const msg = (channel, extra = {}) => { const m = Object.assign({ id: "MSG" + (++n), channel, status: "sent", provider_id: "P" + n, to: "x", created_at: new Date(clock).toISOString() }, extra); store.put("messages", m); return m; };

// 1. Interakt reports a failure for a logged message (display name not approved)
const m1 = msg("whatsapp");
crm.providerStatus({ channel: "whatsapp", id: m1.id, status: "failed", error: "131037 - The 555 business phone number used to send the request does not have an approved display name." });
ok(store.get("messages", m1.id).status === "failed", "message marked failed");
ok(/display name/.test(store.get("messages", m1.id).error), "reason saved on the message");
ok(bell(admin).length === 1 && bell(ops).length === 1, "admin and operations get a bell alert");
ok(bell(agent).length === 0, "sales agents are not alerted");
ok(crm.channelAlerts(admin).length === 1 && crm.channelAlerts(agent).length === 0, "banner list for admin/ops only");
ok(crm.takeChannelAlerts().length === 1 && crm.takeChannelAlerts().length === 0, "one alert email queued, taken once");

// 2. same failure again: counted, not re-notified (no spam)
crm.providerStatus({ channel: "whatsapp", provider_id: msg("whatsapp").provider_id, status: "failed", error: "131037 - no approved display name" });
ok(bell(admin).length === 1, "no second bell for the same problem within 6 hours");
ok(crm.channelAlerts(admin)[0].count === 2, "count goes up");

// 3. test / OTP messages not in our log still raise alerts
crm.providerStatus({ channel: "whatsapp", id: "test-123", provider_id: "unknown", status: "failed", error: "You've exhausted your free trial messaging limit" });
ok(crm.channelAlerts(admin).length === 2, "unknown message (test send) still alerts");

// 4. recipient problems alert only at 5+ per hour
for (let i = 0; i < 4; i++) crm.providerStatus({ channel: "email", provider_id: msg("email").provider_id, status: "failed", error: "Bounced: mailbox does not exist" });
ok(!crm.channelAlerts(admin).some(a => a.channel === "email"), "4 bounces: no alert");
crm.providerStatus({ channel: "email", provider_id: msg("email").provider_id, status: "failed", error: "Bounced: mailbox does not exist" });
ok(crm.channelAlerts(admin).some(a => a.key === "email:recipients"), "5th bounce within the hour: alert");

// 5. a delivered message clears that channel's alerts; email alert stays
const m9 = msg("whatsapp");
crm.providerStatus({ channel: "whatsapp", id: m9.id, status: "delivered" });
ok(store.get("messages", m9.id).status === "delivered", "delivered recorded");
ok(!crm.channelAlerts(admin).some(a => a.channel === "whatsapp"), "WhatsApp alerts cleared by a delivery");
ok(crm.channelAlerts(admin).some(a => a.channel === "email"), "email alert still open");

// 6. mark fixed by hand; agents can't
assert.throws(() => crm.resolveChannelAlert(agent, "email:recipients"), /admins or operations/); passed++;
ok(crm.resolveChannelAlert(ops, "email:recipients").length === 0, "operations can mark it fixed");

// 7. failure at send time (markMessage failed) alerts too; sent→failed only once
const m10 = msg("whatsapp", { status: "queued" });
crm.markMessage(m10.id, "failed", { error: "Interakt refused template \"kyc_approved\": HTTP 400" });
ok(crm.channelAlerts(admin).some(a => /refused template/.test(a.text)), "send-time failure alerts");
ok(crm.meta(admin).channel_alerts.length === 1, "meta carries the banner list");

// 8. after 6 hours an unresolved problem is notified again
clock += 7 * 3600e3; const before = bell(admin).length;
crm.markMessage(msg("whatsapp").id, "failed", { error: "Interakt refused template \"kyc_approved\": HTTP 400" });
ok(bell(admin).length === before + 1, "reminder after 6 hours if still failing");
console.log(`✔ Delivery alerts: ${passed} checks passed`);
