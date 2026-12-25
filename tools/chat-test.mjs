// Client chat (Dec 24): hours in India time, the sales owner first then the support queue, staff replies, the AI step
// (context and answers, without calling the real API), permissions and settings.
//   node tools/chat-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
const ai = require("../lib/ai.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-23T05:30:00Z"); // Wednesday 11:00 IST
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)) });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin Boss", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
const SAM = crm.saveUser(ADMIN, { name: "Sam Rao", username: "sam", role: "agent", password: "Strong-pass-321", must_change_password: false });
const ANA = crm.saveUser(ADMIN, { name: "Ana Shah", username: "ana", role: "agent", password: "Strong-pass-322", must_change_password: false });
const SUP = crm.saveUser(ADMIN, { name: "Rohit Support", username: "rohit", role: "compliance", password: "Strong-pass-654", must_change_password: false });
let k = 0;
const client = first => { const r = crm.portalRegister({ first_name: first, last_name: "Test", email: first.toLowerCase() + "@example.com", dial_code: "+91", phone: String(9700000000 + ++k), country: "India", password: "Client-pass-2026", terms: true });
  crm.portalVerifyEmail(r.verify_token); const l = store.all("leads").find(z => z.client_id === r.client.id); l.owner_id = SAM.id; store.put("leads", l); return { id: r.client.id }; };
const C = client("Arjun");
store.put("accounts", { id: "A1", client_id: C.id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login: "44608", leverage: 100, currency: "USD", balance: 1226, pw_once: "Secret-Pw-1", created_at: new Date(T).toISOString() });
store.put("payments", { id: "P1", type: "withdrawal", client_id: C.id, account_id: "A1", amount: 54, reference: "W-ZK4FZK", status: "approved", method: "upi", method_name: "UPI", created_at: new Date(T - 3600e3).toISOString(), approved_at: new Date(T - 1800e3).toISOString() });

/* off by default */
ok(crm.portalChat(C).enabled === false, "chat is switched off until an admin turns it on");
throws(() => crm.portalChatSend(C, "hi"), /not available/, "no messages while it's off");
throws(() => crm.saveChatSettings(SAM, { enabled: true }), /Only admins/, "only admins change chat settings");
throws(() => crm.saveChatSettings(ADMIN, { days: { mon: { open: true, from: "19:00", to: "10:00" } } }), /before closing/, "opening time must be before closing time");
throws(() => crm.saveChatSettings(ADMIN, { owner_minutes: 0 }), /1 to 60/, "owner minutes 1 to 60");
const st = crm.saveChatSettings(ADMIN, { enabled: true, team: [SUP.id], holidays: ["2026-12-25", "bad"] });
ok(st.enabled && st.team.length === 1 && st.holidays.join() === "2026-12-25" && st.owner_minutes === 3 && st.route === "owner_first", "admin switches it on: support team, holidays (bad date dropped), 3 minutes, owner first");
ok(st.days.sat.open === false && st.days.mon.from === "10:00" && st.days.fri.to === "19:00" && st.hours_text === "10:00 AM – 7:00 PM IST, Mon–Fri", "default hours: 10 AM to 7 PM IST, Monday to Friday");

/* hours */
const at = iso => crm.chatHours(Date.parse(iso));
ok(at("2026-12-23T05:30:00Z").open, "Wednesday 11:00 IST: open");
ok(!at("2026-12-23T13:30:00Z").open && /Thursday 10:00 AM/.test(at("2026-12-23T13:30:00Z").next_open_label), "Wednesday 19:00 IST: closed, back Thursday 10:00 AM");
ok(!at("2026-12-24T13:31:00Z").open && /Saturday|Sunday|Monday 10:00 AM/.test(at("2026-12-24T13:31:00Z").next_open_label) && /Monday 10:00 AM/.test(at("2026-12-24T13:31:00Z").next_open_label), "Thursday evening: Friday 25 Dec is a holiday, weekend closed, so back Monday 10:00 AM");
ok(!at("2026-12-26T06:00:00Z").open, "Saturday: closed");

/* no AI: straight to a person, the sales owner first */
crm.heartbeat(SAM); crm.heartbeat(SUP);
let v = crm.portalChat(C);
ok(v.enabled && v.team_online && !v.ai && /Hi Arjun!/.test(v.welcome) && v.messages.length === 0, "client opens chat: welcome with their name, team online, no AI (no key)");
v = crm.portalChatSend(C, "Where is my withdrawal?");
ok(!v.ask_ai && v.chat.status === "waiting" && /Connecting you to Sam, your account manager/.test(v.messages.at(-1).text), "without the AI the first message goes straight to the sales owner");
ok(store.all("notifications").some(x => x.user_id === SAM.id && /Chat waiting: Arjun/.test(x.text)), "the sales owner is notified");
ok(crm.listChats(SAM, { tab: "waiting" }).length === 1 && crm.listChats(SUP, { tab: "waiting" }).length === 0, "the owner sees it; the support team doesn't yet");
ok(crm.listChats(ANA, { tab: "all" }).length === 0, "another sales agent can't see it");
throws(() => crm.getChat(ANA, crm.listChats(SAM)[0].id), /not found/, "another agent can't open it");
const id = crm.listChats(SAM)[0].id;
ok(crm.listChats(SAM)[0].owner_seconds_left === 180, "owner has 3 minutes");
T += 2 * 60000; crm.tick();
ok(crm.listChats(SUP, { tab: "waiting" }).length === 0, "after 2 minutes still with the owner");
T += 61000; crm.tick();
ok(crm.listChats(SUP, { tab: "waiting" }).length === 1 && store.get("chats", id).routed === "queue", "after 3 minutes it moves to the support queue");
ok(store.all("notifications").some(x => x.user_id === SUP.id && /support queue/.test(x.text)), "the support team is notified");
throws(() => crm.chatReply(SUP, id, "hello"), /Take the chat first/, "reply needs the chat taken");
let g = crm.chatTake(SUP, id);
ok(g.status === "open" && g.mine && g.can_reply && /Rohit joined/.test(g.messages.at(-1).text), "support takes it; the client sees who joined");
ok(g.client.accounts[0].login === "44608" && g.client.payments[0].reference === "W-ZK4FZK", "staff see the client's accounts and money beside the chat");
const before = store.all("messages").filter(m => m.template_id === "tpl_chat_reply").length;
crm.portalChat(C); // the client has the chat open
g = crm.chatReply(SUP, id, "Hi Arjun, your UPI payout goes out today.");
ok(g.messages.at(-1).who === "staff" && g.messages.at(-1).mine, "staff reply saved");
ok(store.all("messages").filter(m => m.template_id === "tpl_chat_reply").length === before, "client was looking at the chat a moment ago: no email");
T += 5 * 60000; crm.chatReply(SUP, id, "It has been sent.");
ok(store.all("messages").filter(m => m.template_id === "tpl_chat_reply").length === before + 1, "client away: emailed that the team replied");
T += 60000; crm.chatReply(SUP, id, "Anything else?");
ok(store.all("messages").filter(m => m.template_id === "tpl_chat_reply").length === before + 1, "at most one email per 30 minutes");
v = crm.portalChat(C);
ok(v.chat.with_person && v.chat.staff_name === "Rohit Support" && v.messages.filter(m => m.who === "staff").length === 3 && v.messages.find(m => m.who === "staff").by_name === "Rohit Support", "client sees the staff replies with the name");
ok(crm.portalChatUnread(C).unread === 0, "reading clears the unread count");
throws(() => crm.chatClose(SAM, id), /Only the person handling it/, "an agent can't close someone else's chat");
crm.chatClose(SUP, id);
v = crm.portalChatSend(C, "One more thing");
ok(v.chat.id !== id && v.chat.status === "waiting", "after closing, a new message starts a new chat");

/* out of hours */
const D = client("Divya");
T = Date.parse("2026-12-26T06:00:00Z"); // Saturday
v = crm.portalChat(D); ok(!v.team_online && /Monday 10:00 AM/.test(v.next_open), "Saturday: the client sees the team is offline until Monday 10:00 AM");
v = crm.portalChatSend(D, "Hello?");
ok(/Our team is offline now\. Sam, your account manager, will reply from Monday 10:00 AM IST/.test(v.messages.at(-1).text), "offline message names the owner and the next opening");
const did = v.chat.id;
T += 3600e3; crm.tick(); ok(store.get("chats", did).routed === "owner", "outside hours the owner's 3 minutes don't run");
T = Date.parse("2026-12-28T04:31:00Z"); crm.tick(); ok(store.get("chats", did).routed === "owner", "Monday 10:01: still the owner's");
T = Date.parse("2026-12-28T04:33:30Z"); crm.tick(); ok(store.get("chats", did).routed === "queue", "Monday 10:03: support queue");

/* with the AI */
crm.setAiReady(true);
T = Date.parse("2026-12-28T06:00:00Z");
const E = client("Esha");
store.put("accounts", { id: "A2", client_id: E.id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login: "44700", balance: 50, pw_once: "Secret-Pw-2", created_at: new Date(T).toISOString() });
v = crm.portalChatSend(E, "UPI se deposit kaise karein?");
ok(v.ask_ai && v.chat.status === "ai" && v.ai, "with the AI on, the server is asked to fetch an answer");
const ctx = crm.chatAiContext(v.ask_ai);
ok(ctx.facts.trading_accounts[0].login === "44700" && ctx.messages.at(-1).text === "UPI se deposit kaise karein?" && /UPI payouts/.test(ctx.knowledge), "context: the client's own accounts, the chat and the staff knowledge");
ok(!JSON.stringify(ctx).includes("Secret-Pw") && !JSON.stringify(ctx).includes("password_hash") && !JSON.stringify(ctx).includes("@example.com"), "no passwords, hashes or email in the AI context");
ok(!JSON.stringify(ctx).includes("Arjun") && !JSON.stringify(ctx).includes("44608"), "nothing from another client");
const sp = ai.systemPrompt(ctx);
ok(/Never give trading advice/.test(sp) && /Hinglish/.test(sp) && /Hand over to a person when/.test(sp) && /"handover"/.test(sp), "system prompt: no trading advice, languages, handover rules, JSON answer");
v = crm.chatAiReply(v.ask_ai, { reply: "UPI se deposit: Deposit dabayein...", handover: false, summary: "Asked how to deposit by UPI", lang: "hinglish" });
ok(v.messages.at(-1).who === "ai" && v.messages.at(-1).by_name === "Absel Assistant" && v.chat.status === "ai", "AI answer shown, chat stays with the AI");
ok(crm.listChats(SAM, { tab: "waiting" }).every(r => r.name !== "Esha Test"), "AI chats don't wait for staff");
const eid = v.chat.id;
crm.saveChatSettings(ADMIN, { ai: { may: { accounts: false } } });
ok(!crm.chatAiContext(eid).facts.trading_accounts, "settings: the AI can be stopped from reading accounts");
v = crm.portalChatSend(E, "Mera paisa kat gaya, credit nahi hua!!");
v = crm.chatAiReply(eid, { reply: "Main aapko team se connect kar raha hoon.", handover: true, summary: "Says money was taken but not credited", lang: "hinglish" });
ok(v.chat.status === "waiting" && store.get("chats", eid).summary === "Says money was taken but not credited" && store.get("chats", eid).handover_reason === "ai", "AI hands over with a summary for staff");
// waiting for a person (any hour): the AI still answers new messages, without a second handover
v = crm.portalChatSend(E, "Kab tak hoga?"); ok(v.ask_ai === eid && v.chat.status === "waiting", "while waiting for the team, the AI still answers");
ok(crm.chatAiContext(eid).waiting_for_team === true, "the AI is told the chat already waits for a person");
const hand0 = crm.listChats(SAM, { tab: "waiting" }).length;
v = crm.chatAiReply(eid, { reply: "Team ko bata diya hai, woh jaldi reply karenge.", handover: true, summary: "Asks when it will be fixed" });
ok(v.chat.status === "waiting" && v.messages.at(-1).who === "ai" && v.messages.filter(m => m.who === "system" && /Connecting|offline|back/i.test(m.text)).length <= 1 && crm.listChats(SAM, { tab: "waiting" }).length === hand0, "AI reply shown; no second handover message");
const row = crm.listChats(SAM, { tab: "waiting" }).find(r => r.id === eid);
ok(row && row.summary && row.lang === "hinglish", "inbox shows the AI summary and language");
crm.chatTake(SAM, eid);
v = crm.portalChatSend(E, "Hello?"); ok(!v.ask_ai && v.chat.status === "open", "once a person takes the chat, the AI stops answering");
g = crm.chatHandBack(SAM, eid);
ok(g.status === "ai" && !g.assigned_name, "staff can hand it back to the AI");
v = crm.portalChatSend(E, "thanks"); ok(v.ask_ai === eid, "back with the AI");
v = crm.chatAiReply(eid, { error: "timeout" });
ok(v.chat.status === "waiting" && store.get("chats", eid).handover_reason === "ai_error", "AI error: goes to a person, the client isn't left without an answer");
v = crm.portalChatTeam(E); ok(v.chat.status === "waiting" && v.messages.filter(m => /Connecting/.test(m.text)).length >= 1, "Talk to our team while already waiting: no duplicate handover");
crm.portalChatRate(E, true); ok(store.get("chats", eid).rating === 1, "client rates the chat");

/* limits */
const F = client("Farah"); crm.setAiReady(false);
for (let i = 0; i < 15; i++) crm.portalChatSend(F, "msg " + i);
throws(() => crm.portalChatSend(F, "msg 16"), /very fast/, "at most 15 messages a minute");
throws(() => crm.portalChatSend(F, "   "), /Type a message/, "empty message refused");

/* the AI client helpers */
ok(JSON.stringify(ai.turns([{ role: "assistant", text: "hi" }, { role: "user", text: "a" }, { role: "user", text: "b" }, { role: "assistant", text: "c" }])) === JSON.stringify([{ role: "user", content: "a\nb" }, { role: "assistant", content: "c" }]), "turns: starts with the client, merges repeats");
ok(ai.parse('Sure {"reply":"Hello","handover":true,"summary":"x","lang":"en"}').handover === true && ai.parse("plain text").reply === "plain text", "parse: JSON answer, or plain text as the reply");
ok(!ai.configured() || process.env.ANTHROPIC_API_KEY, "no key: AI not configured");

/* back-office badge and meta */
ok(crm.meta(SUP).chat.waiting >= 1 && crm.meta(SUP).chat.can, "support sees the waiting count");
ok(crm.meta(ANA).chat.waiting === 0, "an agent with no chats sees none");
console.log(`✔ chat: ${n} checks passed`);
