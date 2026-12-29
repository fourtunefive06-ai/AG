"use strict";
/* Phone numbers for WhatsApp/SMS: turn whatever was saved (with or without country code, with a leading 0, the country code typed
   twice, spaces and dashes) into country code + national number, using the client's country when the code is missing.
   Examples: India, "9437533292" → +91 9437533292 · "+91 91 98765 43210" → +91 9876543210 · UK, "07700 900123" → +44 7700900123 */
const COUNTRIES = require("../public/countries.js").list; // [["India", "+91"], …]
const fold = s => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
const BY_NAME = new Map(COUNTRIES.map(([n, d]) => [fold(n), d.replace(/\D/g, "")]));
Object.entries({ uae: "971", unitedarabemirates: "971", uk: "44", unitedkingdom: "44", greatbritain: "44", usa: "1", unitedstates: "1", unitedstatesofamerica: "1", ksa: "966" }).forEach(([k, v]) => { if (!BY_NAME.has(k)) BY_NAME.set(k, v); });
const CODES = [...new Set(COUNTRIES.map(([, d]) => d.replace(/\D/g, "")).filter(Boolean))].sort((a, b) => b.length - a.length);
// national number lengths we're sure about (main markets); other countries: 6–12 digits
const LEN = { "91": [10], "92": [10], "880": [10], "94": [9], "977": [10], "971": [9], "966": [9], "974": [8], "968": [8], "965": [8], "973": [8], "44": [10], "1": [10], "61": [9], "234": [10], "254": [9], "233": [9], "27": [9], "256": [9], "255": [9], "60": [9, 10], "62": [9, 10, 11, 12], "63": [10], "65": [8], "66": [9], "84": [9, 10], "20": [10], "213": [9], "212": [9], "263": [9], "260": [9], "33": [9], "49": [10, 11], "994": [9], "54": [10] };
const fits = (cc, n) => (LEN[cc] || [6, 7, 8, 9, 10, 11, 12]).includes(n.length);
const ccOf = country => { const c = String(country || "").trim(); if (/^\+?\d{1,4}$/.test(c)) return c.replace(/\D/g, ""); return BY_NAME.get(fold(c)) || ""; };

// → { countryCode: "+91", phoneNumber: "9437533292", e164: "+919437533292", guessed: bool } or null when there's no usable number
function normalizePhone({ dial, phone, country, full } = {}) {
  let cc = String(dial || "").replace(/\D/g, ""), num = String(phone || "").replace(/\D/g, "");
  if (!num && full) num = String(full).replace(/\D/g, "");
  if (!num) return null;
  const hadPlus = /^\s*(\+|00)/.test(String(phone || full || ""));
  num = num.replace(/^00/, "");
  const home = ccOf(country);
  let guessed = false;
  if (cc) {
    // code typed again in the number ("91" + "919876543210"), or a trunk 0 ("0" + "7700900123")
    if (num.startsWith(cc) && !fits(cc, num) && fits(cc, num.slice(cc.length))) num = num.slice(cc.length);
    num = num.replace(/^0+/, "");
  } else {
    const n0 = num.replace(/^0+/, "");
    // 1) the client's country: number already starts with its code, or is a plain national number
    if (home && num.startsWith(home) && fits(home, num.slice(home.length))) { cc = home; num = num.slice(home.length); }
    else if (home && !hadPlus && fits(home, n0)) { cc = home; num = n0; guessed = true; }
    // 2) a full international number (starts with any known code and the rest has the right length)
    else { const k = CODES.find(c => num.startsWith(c) && LEN[c] && fits(c, num.slice(c.length))); if (k) { cc = k; num = num.slice(k.length); } }
    // 3) no country known: a 10-digit mobile starting 6–9 is Indian (our main market)
    if (!cc && /^[6-9]\d{9}$/.test(n0)) { cc = "91"; num = n0; guessed = true; }
    if (!cc && home) { cc = home; num = n0; guessed = true; }
    if (!cc) { const k = CODES.find(c => num.startsWith(c) && num.length - c.length >= 6); if (!k) return null; cc = k; num = num.slice(k.length); }
  }
  num = num.replace(/^0+/, "");
  if (num.length < 6 || num.length > 13) return null;
  return { countryCode: "+" + cc, phoneNumber: num, e164: "+" + cc + num, guessed };
}
module.exports = { normalizePhone, ccOf };
