// Phone clean-up for WhatsApp/SMS (lib/phone.js): missing country code, leading 0, code typed twice, any country.
//   node tools/phone-test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { normalizePhone: N } = require("../lib/phone.js");
const { splitPhone } = require("../lib/channels.js");
let n = 0; const eq = (a, e, m) => { const got = a ? a.e164 : null; if (got !== e) { console.error("FAIL", m, "→", got, "expected", e); process.exit(1); } n++; };
eq(N({ phone: "9437533292", country: "India" }), "+919437533292", "India, no code");
eq(N({ phone: "+9437533292" }), "+919437533292", "Indian number saved with + but no 91 (the failed KYC message)");
eq(N({ phone: "8908116104" }), "+918908116104", "10-digit 6–9 mobile, no country → India");
eq(N({ dial: "+91", phone: "919876543210" }), "+919876543210", "91 typed twice");
eq(N({ dial: "+91", phone: "09876543210" }), "+919876543210", "leading 0 after the code");
eq(N({ phone: "07700 900123", country: "United Kingdom" }), "+447700900123", "UK national with 0");
eq(N({ phone: "0501234567", country: "United Arab Emirates" }), "+971501234567", "UAE national with 0");
eq(N({ phone: "+971 50 123 4567" }), "+971501234567", "UAE international");
eq(N({ phone: "923001234567", country: "Pakistan" }), "+923001234567", "Pakistan with code, no +");
eq(N({ dial: "+92", phone: "3001234567" }), "+923001234567", "Pakistan with dial code");
eq(N({ phone: "+2348012345678" }), "+2348012345678", "Nigeria international");
eq(N({ phone: "712345678", country: "Kenya" }), "+254712345678", "Kenya national");
eq(N({ phone: "+94771234567" }), "+94771234567", "real Sri Lankan number stays Sri Lankan");
eq(N({ phone: "0612345678", country: "France" }), "+33612345678", "France national with 0");
eq(N({ phone: "00447700900123" }), "+447700900123", "00 international prefix");
eq(N({ phone: "12" }), null, "too short → nothing sent");
const s = splitPhone("", "", "+8118017470"); if (s.countryCode !== "+91" || s.phoneNumber !== "8118017470") { console.error("FAIL splitPhone", s); process.exit(1); } n++;
console.log(`✔ Phone numbers: ${n} checks passed`);
