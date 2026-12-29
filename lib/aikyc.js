"use strict";
/* AI onboarding check: reads the client's ID and selfie with our paid AI (Gemini or Claude, same keys as the client chat),
   then checks what it read with exact rules (passport machine lines, dates, names). Works for IDs from any country.
   No dependencies. The AI only reads and describes; every decision is made by our own rules in core.js.
   Paid API tiers don't use our data for training. Images go only to the chosen provider and are never logged. */
const env = k => (process.env[k] || "").trim();
const VISION_MODEL = { gemini: "gemini-3.5-flash", claude: "claude-sonnet-5-5" };
const base = p => p === "gemini" ? (env("GEMINI_BASE_URL") || "https://generativelanguage.googleapis.com").replace(/\/+$/, "") : (env("ANTHROPIC_BASE_URL") || "https://api.anthropic.com").replace(/\/+$/, "");

const PROMPT = `You review identity documents for a regulated online broker. You get labelled images: ID_FRONT, maybe ID_BACK, SELFIE, maybe ADDRESS_PROOF.
Read them carefully and report ONLY what you can see. Never guess a value: if a field is unreadable or absent, use null and list it in unreadable_fields.
Dates as YYYY-MM-DD. Countries as ISO 3166-1 alpha-2. Copy names exactly as printed, in Latin letters if the document shows them (else transliterate and say so in notes).
Copy every machine-readable zone (MRZ) line exactly, character for character, using < for fillers.

Answer with ONE JSON object only:
{
 "id": {
  "doc_kind": "passport"|"national_id"|"driving_licence"|"residence_permit"|"voter_id"|"tax_id"|"other_id"|"not_an_id",
  "doc_name": "<name of the document as printed, e.g. 'Republic of India Passport'>",
  "issuing_country": "<ISO2 or null>",
  "full_name": "<as printed or null>", "given_names": "<or null>", "surname": "<or null>",
  "dob": "<YYYY-MM-DD or null>", "doc_number": "<or null>", "expiry": "<YYYY-MM-DD or null>", "issue_date": "<YYYY-MM-DD or null>",
  "has_expiry_field": true|false, "mrz": ["<line>", ...], "has_face_photo": true|false,
  "address": "<address on the ID or null>",
  "unreadable_fields": ["<field>", ...]
 },
 "quality": { "sharp": true|false, "all_corners_visible": true|false, "glare_hides_text": true|false, "readable": true|false },
 "authenticity": { "photo_of_a_screen": true|false, "photocopy_or_print": true|false, "signs_of_editing": true|false, "front_back_same_document": true|false|null, "notes": "<short>" },
 "selfie": { "one_real_face": true|false, "looks_live": true|false, "photo_of_photo_or_screen": true|false, "face_clearly_visible": true|false, "same_person_as_id_photo_guess": "likely"|"unlikely"|"cannot_tell", "notes": "<short>" },
 "address_proof": null | { "doc_kind": "<utility bill, bank statement, ...>", "name": "<or null>", "address": "<or null>", "date": "<YYYY-MM-DD or null>" },
 "confidence": <0..1, how sure you are that every value you gave is correct>
}`;

// images: [{ label, mime, data(base64 without prefix) }]
async function readDocs(images, opts) {
  if (!opts || !opts.key || opts.key.length < 20) return { error: "not_configured" };
  const provider = opts.provider === "claude" ? "claude" : "gemini", model = opts.vision_model || VISION_MODEL[provider];
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), Number(env("AIKYC_TIMEOUT_MS")) || 60000);
  try {
    let r, j, text;
    if (provider === "claude") {
      const content = [];
      for (const im of images) {
        content.push({ type: "text", text: im.label + ":" });
        content.push(im.mime === "application/pdf" ? { type: "document", source: { type: "base64", media_type: im.mime, data: im.data } } : { type: "image", source: { type: "base64", media_type: im.mime, data: im.data } });
      }
      content.push({ type: "text", text: "Report as instructed. JSON only." });
      r = await fetch(base("claude") + "/v1/messages", { method: "POST", signal: ac.signal, headers: { "content-type": "application/json", "x-api-key": opts.key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 1500, temperature: 0, system: PROMPT, messages: [{ role: "user", content }] }) });
      j = await r.json().catch(() => ({}));
      if (!r.ok) return { error: ((j.error && (j.error.message || j.error.type)) || "HTTP " + r.status).slice(0, 200) };
      text = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("");
    } else {
      const parts = [];
      for (const im of images) { parts.push({ text: im.label + ":" }); parts.push({ inline_data: { mime_type: im.mime, data: im.data } }); }
      parts.push({ text: "Report as instructed. JSON only." });
      r = await fetch(base("gemini") + "/v1beta/models/" + encodeURIComponent(model) + ":generateContent", { method: "POST", signal: ac.signal, headers: { "content-type": "application/json", "x-goog-api-key": opts.key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: PROMPT }] }, contents: [{ role: "user", parts }], generationConfig: { maxOutputTokens: 1500, temperature: 0, responseMimeType: "application/json" } }) });
      j = await r.json().catch(() => ({}));
      if (!r.ok) return { error: ((j.error && (j.error.message || j.error.status)) || "HTTP " + r.status).slice(0, 200) };
      const c = (j.candidates || [])[0];
      text = c && c.content ? (c.content.parts || []).map(p => p.text || "").join("") : "";
      if (!text && c && c.finishReason) return { error: "blocked (" + c.finishReason + ")" };
    }
    const o = parseJson(text);
    return o ? { result: normalize(o), model: provider + ":" + model } : { error: "unreadable answer" };
  } catch (e) {
    return { error: e.name === "AbortError" ? "timeout" : "network" };
  } finally { clearTimeout(timer); }
}
function parseJson(t) { t = String(t || ""); const i = t.indexOf("{"), k = t.lastIndexOf("}"); if (i < 0 || k <= i) return null; try { return JSON.parse(t.slice(i, k + 1)); } catch (e) { return null; } }
const str = v => (v == null || v === "" ? null : String(v).trim().slice(0, 200));
const date = v => { const s = str(v); return s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + "T00:00:00Z")) ? s : null; };
const bool = v => v === true;
function normalize(o) {
  const id = o.id || {}, q = o.quality || {}, a = o.authenticity || {}, s = o.selfie || {}, ap = o.address_proof;
  return {
    id: { doc_kind: str(id.doc_kind) || "other_id", doc_name: str(id.doc_name), issuing_country: (str(id.issuing_country) || "").toUpperCase().slice(0, 2) || null,
      full_name: str(id.full_name), given_names: str(id.given_names), surname: str(id.surname), dob: date(id.dob), doc_number: str(id.doc_number), expiry: date(id.expiry), issue_date: date(id.issue_date),
      has_expiry_field: bool(id.has_expiry_field), mrz: Array.isArray(id.mrz) ? id.mrz.map(x => String(x).toUpperCase().replace(/\s+/g, "")).filter(Boolean).slice(0, 3) : [], has_face_photo: bool(id.has_face_photo),
      address: str(id.address), unreadable_fields: Array.isArray(id.unreadable_fields) ? id.unreadable_fields.map(String).slice(0, 12) : [] },
    quality: { sharp: bool(q.sharp), all_corners_visible: bool(q.all_corners_visible), glare_hides_text: bool(q.glare_hides_text), readable: bool(q.readable) },
    authenticity: { photo_of_a_screen: bool(a.photo_of_a_screen), photocopy_or_print: bool(a.photocopy_or_print), signs_of_editing: bool(a.signs_of_editing), front_back_same_document: a.front_back_same_document === false ? false : a.front_back_same_document === true ? true : null, notes: str(a.notes) },
    selfie: { one_real_face: bool(s.one_real_face), looks_live: bool(s.looks_live), photo_of_photo_or_screen: bool(s.photo_of_photo_or_screen), face_clearly_visible: bool(s.face_clearly_visible), same_person_guess: ["likely", "unlikely"].includes(s.same_person_as_id_photo_guess) ? s.same_person_as_id_photo_guess : "cannot_tell", notes: str(s.notes) },
    address_proof: ap && typeof ap === "object" ? { doc_kind: str(ap.doc_kind), name: str(ap.name), address: str(ap.address), date: date(ap.date) } : null,
    confidence: Math.max(0, Math.min(1, Number(o.confidence) || 0)),
  };
}

/* ---------- Passport / ID machine lines (ICAO 9303): exact check digits, so a misread or edited number is caught ---------- */
const MRZ_W = [7, 3, 1];
const mrzVal = ch => ch === "<" ? 0 : /\d/.test(ch) ? +ch : /[A-Z]/.test(ch) ? ch.charCodeAt(0) - 55 : -1;
function mrzDigit(s) { let t = 0; for (let i = 0; i < s.length; i++) { const v = mrzVal(s[i]); if (v < 0) return -1; t += v * MRZ_W[i % 3]; } return t % 10; }
const ok = (field, d) => d === "<" ? /^<*$/.test(field) : mrzDigit(field) === +d;
function mrzDate(yymmdd, future) {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = +yymmdd.slice(0, 2), nowYY = new Date().getUTCFullYear() % 100;
  const century = future ? 2000 : (yy > nowYY ? 1900 : 2000);
  return `${century + yy}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
}
const mrzName = s => { const [sur, giv] = s.split("<<"); return { surname: (sur || "").replace(/</g, " ").trim(), given_names: (giv || "").replace(/</g, " ").trim() }; };
// lines: 2×44 (passport, TD3), 2×36 (TD2) or 3×30 (ID card, TD1). Returns { format, valid, checks:{...}, fields } or null
function parseMrz(lines) {
  const L = (lines || []).map(x => String(x).toUpperCase().replace(/\s+/g, ""));
  if (L.length === 2 && L[0].length === 44 && L[1].length === 44) {
    const [a, b] = L, f = { doc_number: b.slice(0, 9).replace(/</g, ""), nationality: b.slice(10, 13), dob: mrzDate(b.slice(13, 19)), sex: b[20], expiry: mrzDate(b.slice(21, 27), true), issuing: a.slice(2, 5), ...mrzName(a.slice(5)) };
    const checks = { number: ok(b.slice(0, 9), b[9]), dob: ok(b.slice(13, 19), b[19]), expiry: ok(b.slice(21, 27), b[27]), personal: ok(b.slice(28, 42), b[42]), composite: mrzDigit(b.slice(0, 10) + b.slice(13, 20) + b.slice(21, 43)) === +b[43] };
    return { format: "TD3", valid: Object.values(checks).every(Boolean), checks, fields: f };
  }
  if (L.length === 2 && L[0].length === 36 && L[1].length === 36) {
    const [a, b] = L, f = { doc_number: b.slice(0, 9).replace(/</g, ""), nationality: b.slice(10, 13), dob: mrzDate(b.slice(13, 19)), sex: b[20], expiry: mrzDate(b.slice(21, 27), true), issuing: a.slice(2, 5), ...mrzName(a.slice(5)) };
    const checks = { number: ok(b.slice(0, 9), b[9]), dob: ok(b.slice(13, 19), b[19]), expiry: ok(b.slice(21, 27), b[27]), composite: mrzDigit(b.slice(0, 10) + b.slice(13, 20) + b.slice(21, 35)) === +b[35] };
    return { format: "TD2", valid: Object.values(checks).every(Boolean), checks, fields: f };
  }
  if (L.length === 3 && L.every(x => x.length === 30)) {
    const [a, b, c] = L, f = { doc_number: a.slice(5, 14).replace(/</g, ""), issuing: a.slice(2, 5), dob: mrzDate(b.slice(0, 6)), sex: b[7], expiry: mrzDate(b.slice(8, 14), true), nationality: b.slice(15, 18), ...mrzName(c) };
    const checks = { number: ok(a.slice(5, 14), a[14]), dob: ok(b.slice(0, 6), b[6]), expiry: ok(b.slice(8, 14), b[14]), composite: mrzDigit(a.slice(5, 30) + b.slice(0, 7) + b.slice(8, 15) + b.slice(18, 29)) === +b[29] };
    return { format: "TD1", valid: Object.values(checks).every(Boolean), checks, fields: f };
  }
  return null;
}

/* ---------- Names: spelling, order, accents, initials and middle names may differ ---------- */
const fold = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z\s]/g, " ").replace(/\s+/g, " ").trim();
function lev(a, b) { const m = a.length, n = b.length; if (!m) return n; if (!n) return m; let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }
const sim = (a, b) => 1 - lev(a, b) / Math.max(a.length, b.length, 1);
// profile: "Priya Sharma", doc: "SHARMA PRIYA K" → { score 0..1, verdict: "same"|"close"|"different", detail }
function nameMatch(profile, doc) {
  const P = fold(profile).split(" ").filter(Boolean), D = fold(doc).split(" ").filter(Boolean);
  if (!P.length || !D.length) return { score: 0, verdict: "different", detail: "Name missing" };
  const used = new Set(); let hit = 0, near = 0;
  for (const p of P) {
    let best = -1, bs = 0;
    D.forEach((d, i) => { if (used.has(i)) return; const s = p === d ? 1 : (p.length === 1 || d.length === 1) && p[0] === d[0] ? 0.9 : sim(p, d); if (s > bs) { bs = s; best = i; } });
    if (best >= 0 && bs >= 0.8) { used.add(best); if (bs === 1) hit++; else near++; }
  }
  const covered = (hit + near) / P.length, extra = D.length - used.size;
  const score = Math.round((hit + near * 0.85) / P.length * 100) / 100;
  // all typed names found; extra middle names on the ID are fine
  const verdict = covered === 1 && near === 0 ? "same" : covered === 1 ? "close" : "different";
  return { score, verdict, detail: verdict === "same" ? (extra ? `Same (ID also has ${extra} more name${extra > 1 ? "s" : ""})` : "Same name") : verdict === "close" ? "Same name, small spelling difference" : `Typed "${profile}", ID says "${doc}"` };
}

const ageOn = (dob, day = new Date()) => { if (!dob) return null; const d = new Date(dob + "T00:00:00Z"); let a = day.getUTCFullYear() - d.getUTCFullYear(); const m = day.getUTCMonth() - d.getUTCMonth(); if (m < 0 || (m === 0 && day.getUTCDate() < d.getUTCDate())) a--; return a; };

// Common throwaway email domains (short built-in list; extend in settings if needed)
const DISPOSABLE = new Set("mailinator.com guerrillamail.com 10minutemail.com tempmail.com temp-mail.org yopmail.com trashmail.com getnada.com sharklasers.com dispostable.com maildrop.cc fakeinbox.com throwawaymail.com mintemail.com mohmal.com emailondeck.com tempr.email moakt.com burnermail.io spamgourmet.com".split(" "));
const disposable = email => DISPOSABLE.has(String(email || "").split("@")[1] || "");

// ISO3 (machine lines) → ISO2 for the countries we see most; others compare as-is
const ISO3 = { IND: "IN", ARE: "AE", PAK: "PK", BGD: "BD", NPL: "NP", LKA: "LK", GBR: "GB", USA: "US", CAN: "CA", AUS: "AU", DEU: "DE", FRA: "FR", NLD: "NL", ITA: "IT", ESP: "ES", SAU: "SA", QAT: "QA", KWT: "KW", OMN: "OM", BHR: "BH", EGY: "EG", NGA: "NG", KEN: "KE", ZAF: "ZA", MYS: "MY", SGP: "SG", IDN: "ID", PHL: "PH", THA: "TH", VNM: "VN", CHN: "CN", JPN: "JP", KOR: "KR", TUR: "TR", RUS: "RU", UKR: "UA", BRA: "BR", MEX: "MX", ARG: "AR", COL: "CO", IRN: "IR", IRQ: "IQ", JOR: "JO", LBN: "LB", MAR: "MA", DZA: "DZ", TUN: "TN", GHA: "GH", UGA: "UG", TZA: "TZ", ETH: "ET", POL: "PL", ROU: "RO", PRT: "PT", IRL: "IE", CHE: "CH", AUT: "AT", BEL: "BE", SWE: "SE", NOR: "NO", DNK: "DK", FIN: "FI", NZL: "NZ", "D<<": "DE" };
const iso2 = c => !c ? null : c.length === 2 ? c.toUpperCase() : ISO3[c.toUpperCase()] || null;

module.exports = { readDocs, normalize, parseMrz, mrzDigit, nameMatch, fold, ageOn, disposable, iso2, VISION_MODEL, PROMPT };
