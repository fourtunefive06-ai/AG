// AI onboarding check (Hostinger build): reading, rules, decision, modes, withdrawal hold, ops view.
//   node tools/aikyc-test.mjs
import { createRequire } from "node:module";
import http from "node:http";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");
const K = require("../lib/aikyc.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? " [" + e.message + "]" : " (no error)")); };
let T = Date.parse("2026-12-29T16:00:00Z"); // 21:30 IST, Tuesday: team offline
const store = createMemoryStore(); store.transaction = fn => fn();
const crm = createCRM({ store, now: () => new Date(T), hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)), mt5Mode: () => "api" });
crm.ensureDefaults();
const ADMIN = crm.saveUser(crm.SYSTEM, { name: "Admin One", username: "admin1", role: "admin", password: "Strong-pass-123", must_change_password: false });
const OPS = crm.saveUser(ADMIN, { name: "Omar Ops", username: "omar", role: "operations", password: "Strong-pass-321", must_change_password: false });
const AGENT = crm.saveUser(ADMIN, { name: "Sam Agent", username: "sam", role: "agent", password: "Strong-pass-654", must_change_password: false });
let k = 0, tk = 1; const iso = t => new Date(t).toISOString();
const client = (first, last, o = {}) => { const r = crm.portalRegister({ first_name: first, last_name: last, email: o.email || first.toLowerCase() + ++k + "@gmail.com", dial_code: "+91", phone: o.phone || String(9700000000 + k), password: "Client-pass-2026", country: o.country || "India", terms: true }, { ip: "1.2.3.4" });
  crm.portalVerifyEmail(r.verify_token); const x = store.get("clients", r.client.id); Object.assign(x, { dob: o.dob || "1994-03-14", address: "12 MG Road", city: "Pune", kyc: { status: "pending", submitted_at: iso(T - 60000 * ++tk) } }); store.put("clients", x);
  for (const kind of ["kyc_id", "kyc_selfie"]) store.put("files", { id: "F" + ++tk, client_id: x.id, kind, name: kind + ".jpg", type: "image/jpeg", size: 10, data: "data:image/jpeg;base64,QUJD", review: "pending", created_at: iso(T) });
  return x; };
const goodAi = (x, e = {}) => K.normalize(Object.assign({
  id: Object.assign({ doc_kind: "national_id", doc_name: "National ID card", issuing_country: "IN", full_name: (x.first_name + " " + x.last_name).toUpperCase(), dob: x.dob, doc_number: "ID" + x.id.slice(-6), expiry: null, has_expiry_field: false, mrz: [], has_face_photo: true, unreadable_fields: [] }, e.id || {}),
  quality: Object.assign({ sharp: true, all_corners_visible: true, glare_hides_text: false, readable: true }, e.quality || {}),
  authenticity: Object.assign({ photo_of_a_screen: false, photocopy_or_print: false, signs_of_editing: false, front_back_same_document: null }, e.authenticity || {}),
  selfie: Object.assign({ one_real_face: true, looks_live: true, photo_of_photo_or_screen: false, face_clearly_visible: true, same_person_as_id_photo_guess: "likely" }, e.selfie || {}),
  address_proof: null, confidence: e.confidence ?? 0.96 }, {}));
const FACE = { ok: true, id_faces: 1, selfie_faces: 1, score: 0.72 }, IP = { country: "IN", datacenter: false, known: true }, CLEAN = { checked: true, matches: [] };
const run = (x, ai, face = FACE, ip = IP, sanc = CLEAN) => { const r = crm.aiKycStart(x.id); return crm.aiKycEvaluate(r.id, ai, face, ip, sanc, { model: "test", ms: 5 }); };
const chk = (r, id) => (r.checks || []).find(c => c.id === id) || {};

/* ---------- reading helpers ---------- */
ok(K.parseMrz(["P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C36UTO7408122F1204159ZE184226B<<<<<10"]).valid, "passport machine lines: ICAO sample is valid");
ok(!K.parseMrz(["P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C46UTO7408122F1204159ZE184226B<<<<<10"]).valid, "passport machine lines: one changed digit is caught");
ok(K.parseMrz(["I<UTOD231458907<<<<<<<<<<<<<<<", "7408122F1204159UTO<<<<<<<<<<<6", "ERIKSSON<<ANNA<MARIA<<<<<<<<<<"]).valid, "ID card machine lines (3×30) valid");
ok(K.nameMatch("Priya Sharma", "SHARMA PRIYA KUMARI").verdict === "same" && K.nameMatch("José García", "JOSE GARCIA").verdict === "same", "names: order, accents and extra middle names are fine");
ok(K.nameMatch("Mohammed Khan", "MOHAMMAD KHAN").verdict === "close" && K.nameMatch("Amit Patel", "SURESH PATEL").verdict === "different", "names: small spelling difference is close, another first name is different");

/* ---------- decisions ---------- */
crm.saveAiKycSettings(ADMIN, { mode: "always" });
const xClean = client("Priya", "Sharma");
ok(crm.aiKycQueue().includes(xClean.id), "queue: pending KYC without an AI review is waiting");
let r = run(xClean, goodAi(xClean));
ok(r.decision === "approve" && !r.reasons.length && r.read.name === "PRIYA SHARMA", "clean application → approve");
ok(!crm.aiKycQueue().includes(xClean.id), "queue: reviewed once per submission");
let plan = crm.aiKycPlan(r.id, false); ok(plan.act === "approve" && plan.bonus === true, "24×7 mode: the AI acts, joining bonus on");
crm.decideKyc(crm.aiKycUser(), xClean.id, "approved", ""); crm.aiKycMarkApproved(r.id);
let x = store.get("clients", xClean.id); ok(x.kyc.status === "approved" && x.kyc.by_ai && x.kyc.recheck_needed, "approved by the AI and flagged for a person's re-check");

const xBlur = client("Rahul", "Verma");
r = run(xBlur, goodAi(xBlur, { quality: { sharp: false, readable: false }, id: { dob: null, unreadable_fields: ["dob"] } }));
ok(r.decision === "redo" && /ID photo isn't clear/.test(r.redo_text), "blurry ID → ask for a new photo, with plain instructions");
ok(crm.aiKycPlan(r.id, false).act === "redo", "new-photo request goes out by itself");

const xName = client("Amit", "Patel");
r = run(xName, goodAi(xName, { id: { full_name: "SURESH PATEL" } }));
ok(r.decision === "review" && r.reasons.some(s => /Name matches/.test(s) && /SURESH PATEL/.test(s)), "different first name → a person, reason written");
ok(crm.aiKycPlan(r.id, false).act === null && store.get("ai_reviews", r.id).acted === "suggested", "review cases are never approved by the AI");

const xKid = client("Arjun", "Singh", { dob: "2000-02-05" });
r = run(xKid, goodAi(xKid, { id: { dob: "2009-02-05" } }));
ok(r.decision === "review" && chk(r, "age").status === "fail" && chk(r, "age").hard && chk(r, "dob").status === "fail", "ID says 17 → hard stop, date of birth mismatch shown");

const xMrz = client("Anna", "Eriksson", { dob: "1974-08-12" });
r = run(xMrz, goodAi(xMrz, { id: { doc_kind: "passport", full_name: "ANNA MARIA ERIKSSON", dob: "1974-08-12", doc_number: "L898902C4", expiry: "2032-04-15", has_expiry_field: true, issuing_country: "SE", mrz: ["P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C46UTO7408122F1204159ZE184226B<<<<<10"] } }));
ok(r.decision === "review" && chk(r, "mrz").status === "fail" && /Check digits/.test(chk(r, "mrz").detail), "passport with a changed number → machine-line check fails → a person");

const xExp = client("Old", "Passport");
r = run(xExp, goodAi(xExp, { id: { doc_kind: "passport", expiry: "2025-01-01", has_expiry_field: true } }));
ok(r.decision === "review" && chk(r, "expiry").status === "fail", "expired ID → a person");

const xScreen = client("Karan", "Mehta");
r = run(xScreen, goodAi(xScreen, { authenticity: { photo_of_a_screen: true }, selfie: { looks_live: false, photo_of_photo_or_screen: true } }), FACE, { country: "SG", datacenter: true, known: true });
ok(r.decision === "review" && chk(r, "original").status === "fail" && chk(r, "live").status === "fail" && chk(r, "ip").status === "warn", "photo of a screen + VPN → a person, all three reasons");

const xSanc = client("Ivan", "Sidorov");
r = run(xSanc, goodAi(xSanc), FACE, IP, { checked: true, matches: [{ list: "UN", ref: "QDi.1", name: "Ivan Petrovich Sidorov" }] });
ok(r.decision === "review" && /compliance/.test(chk(r, "sanctions").detail), "possible sanctions match → compliance");

const xFace = client("Face", "Low");
r = run(xFace, goodAi(xFace), Object.assign({}, FACE, { score: 0.31 }));
ok(r.decision === "review" && /needs 45%/.test(chk(r, "face").detail), "selfie doesn't match the ID photo → a person");
const xNoFace = client("Face", "Down");
r = run(xNoFace, goodAi(xNoFace), null);
ok(r.decision === "review" && /didn't answer/.test(chk(r, "face").detail), "face service down → never approves blind");

const xUnsure = client("Unsure", "Reader");
r = run(xUnsure, goodAi(xUnsure, { confidence: 0.6 }));
ok(r.decision === "review" && r.reasons.some(s => /only 60% sure/.test(s)), "AI not sure enough → a person");

const xDupDoc = client("Second", "Copy", { dob: "1994-03-14" });
r = run(xDupDoc, goodAi(xDupDoc, { id: { full_name: "SECOND COPY", doc_number: "ID" + xClean.id.slice(-6) } }));
ok(r.decision === "review" && /Same ID number as Priya Sharma/.test(chk(r, "dupe").detail), "same ID number as an existing client → a person, named");

const xExpat = client("Ravi", "Nair", { country: "Saudi Arabia" });
r = run(xExpat, goodAi(xExpat), FACE, { country: "SA", datacenter: false, known: true });
ok(r.decision === "approve" && chk(r, "residence").status === "info", "Indian ID, living in Saudi Arabia, connected from there → fine (expat)");
const xUae = client("Omar", "Ali", { country: "United Arab Emirates" }); r = run(xUae, goodAi(xUae), FACE, { country: "AE", datacenter: false, known: true });
ok(r.decision === "review" && chk(r, "country").status === "fail" && chk(r, "country").hard, "profile in a country we don't accept (UAE) → hard stop");

const xErr = client("No", "Answer");
r = run(xErr, { error: "timeout" });
ok(r.decision === "review" && /couldn't read/.test(r.reasons[0]), "AI error → a person");

/* ---------- modes ---------- */
const fresh = () => { const z = client("Mode", "Test" + tk); return run(z, goodAi(z)); };
crm.saveAiKycSettings(ADMIN, { mode: "suggest" }); r = fresh();
ok(crm.aiKycPlan(r.id, false).act === null && store.get("ai_reviews", r.id).acted === "suggested", "suggest mode: AI never acts, ops tap Approve");
crm.saveAiKycSettings(ADMIN, { mode: "off_hours" }); r = fresh();
ok(crm.aiKycPlan(r.id, false).act === "approve", "outside-team-hours mode at 21:30 IST: AI acts");
T = Date.parse("2026-12-29T06:00:00Z"); r = fresh(); // 11:30 IST
ok(crm.aiKycPlan(r.id, false).act === null, "outside-team-hours mode at 11:30 IST: team decides");
crm.saveAiKycSettings(ADMIN, { mode: "always", cap_per_day: 1 }); r = fresh();
ok(crm.aiKycPlan(r.id, false).act === null, "daily cap reached: queues for ops");
crm.saveAiKycSettings(ADMIN, { cap_per_day: 200 }); r = fresh();
ok(crm.aiKycPlan(r.id, true).act === null, "standby (test copy): never acts");
crm.saveAiKycSettings(ADMIN, { mode: "off" }); ok(crm.aiKycQueue().length === 0, "off: nothing queued");
throws(() => crm.saveAiKycSettings(OPS, { mode: "always" }), /Only an admin/, "only an admin changes the settings");

/* ---------- ops view, KYC item, withdrawal hold ---------- */
crm.saveAiKycSettings(ADMIN, { mode: "suggest" });
const xOps = client("Sneha", "Iyer"); store.put("files", { id: "FADDR", client_id: xOps.id, kind: "kyc_address", name: "bill.jpg", type: "image/jpeg", size: 10, data: "data:image/jpeg;base64,QUJD", review: "pending", created_at: iso(T) }); r = run(xOps, goodAi(xOps)); crm.aiKycPlan(r.id, false);
let it = crm.opsItem(OPS, "kyc", xOps.id), cks = it.checks;
ok(cks.find(c => c.id === "ai").status === "pass" && !cks.some(c => c.status === "manual"), "ops app: AI verdict shown, no manual ticks when the AI checked everything");
ok(crm.opsGate(OPS, "kyc", xOps.id, "approved", {}).checked, "ops app: one tap approves a clean AI-checked case");
it = crm.opsItem(OPS, "kyc", xName.id);
ok(it.checks.find(c => c.id === "ai").status === "info" && it.checks.some(c => c.id === "ai_name" && c.status === "warn"), "ops app: needs-a-person case shows the AI's findings");
const acc = { id: "A9001", client_id: xClean.id, kind: "live", type: "ecn", type_name: "ECN", status: "open", login: "9001", leverage: 100, currency: "USD", margin_free: 500, created_at: iso(T) }; store.put("accounts", acc);
const w = { id: "W1", type: "withdrawal", client_id: xClean.id, account_id: acc.id, amount: 100, reference: "W-1", status: "pending", method: "upi", created_at: iso(T), approvals: [] }; store.put("payments", w);
it = crm.opsItem(OPS, "withdrawal", "W1");
ok(it.checks.find(c => c.id === "ai_recheck").hard && it.checks.find(c => c.id === "ai_recheck").status === "fail", "first withdrawal of an AI-approved client is held for a person");
throws(() => crm.aiKycRecheck(AGENT, xClean.id), /compliance or operations/, "sales can't do the re-check");
crm.aiKycRecheck(OPS, xClean.id, "Photo and name checked");
it = crm.opsItem(OPS, "withdrawal", "W1");
ok(it.checks.find(c => c.id === "ai_recheck").status === "pass", "after the re-check the withdrawal can go ahead");
const v = crm.aiKycView(OPS, {});
ok(v.stats.today.total >= 15 && v.rows.length && v.rows[0].client, "AI onboarding page: today's numbers and the list");
throws(() => crm.aiKycView(AGENT, {}), /./, "sales can't open the AI onboarding page");

/* ---------- reading with the AI (mock provider) ---------- */
const answer = { id: { doc_kind: "passport", full_name: "PRIYA SHARMA", dob: "1994-03-14", doc_number: "Z1234567", expiry: "2031-01-01", has_expiry_field: true, mrz: [], has_face_photo: true, unreadable_fields: [] }, quality: { sharp: true, all_corners_visible: true, glare_hides_text: false, readable: true }, authenticity: {}, selfie: { one_real_face: true, looks_live: true }, confidence: 0.93 };
let seen = null;
const srv = http.createServer((req, res) => { let b = ""; req.on("data", d => b += d); req.on("end", () => { seen = { url: req.url, body: JSON.parse(b), key: req.headers["x-goog-api-key"] || req.headers["x-api-key"] };
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(req.url.includes("/v1/messages") ? { content: [{ type: "text", text: "```json\n" + JSON.stringify(answer) + "\n```" }] } : { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] })); }); });
await new Promise(z => srv.listen(0, z));
process.env.GEMINI_BASE_URL = process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:" + srv.address().port;
const imgs = [{ label: "ID_FRONT", mime: "image/jpeg", data: "QUJD" }, { label: "SELFIE", mime: "image/jpeg", data: "REVG" }];
let g = await K.readDocs(imgs, { provider: "gemini", key: "k".repeat(30) });
ok(g.result && g.result.id.doc_number === "Z1234567" && g.result.confidence === 0.93 && /gemini/.test(g.model), "Gemini: reads the documents into checked fields");
ok(seen.body.contents[0].parts.some(p => p.inline_data && p.inline_data.data === "REVG") && seen.body.generationConfig.temperature === 0, "Gemini: images sent inline, temperature 0");
g = await K.readDocs(imgs, { provider: "claude", key: "k".repeat(30) });
ok(g.result && g.result.id.full_name === "PRIYA SHARMA" && seen.body.messages[0].content.some(c => c.type === "image"), "Claude: same result, images as image blocks");
ok((await K.readDocs(imgs, { provider: "gemini", key: "" })).error === "not_configured", "no key → clear error, nothing sent");
srv.close();

console.log(`✔ AI onboarding check: ${n} checks passed`);
