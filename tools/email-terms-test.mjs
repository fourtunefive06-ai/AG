// T&C box in emails: detected by heading, numbered, ends at sign-off; emails without terms render exactly as before
import { createRequire } from "module"; const require = createRequire(import.meta.url);
const { renderEmail } = require("../lib/email-layout.js");
let n = 0; const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } n++; };
const S = { site_url: "https://x.test" };
const plain = "Hi A,\n\nLine one\n• a\n• b\n\n{{button:Go|https://x.test}}\n\nThe X team";
const r0 = renderEmail({ subject: "s", body: plain }, S);
ok(!/TERMS/i.test(r0.html), "no terms box without a heading");
ok(r0.html.includes("<ul") && r0.html.includes(">Go</a>"), "plain body unchanged");
const mid = renderEmail({ subject: "s", body: "Hi,\n\nT&C apply to this offer, see the site.\n\nThe X team" }, S);
ok(!/border-left:4px/.test(mid.html), "T&C mentioned in a sentence is not a box");
const body = "Hi A,\n\nBonus added.\n\nTerms & Conditions:\n1. One per client.\n2) Credit can't be withdrawn,\nonly used for trading.\n- Abuse cancels it.\n\nThe X team";
const r = renderEmail({ subject: "s", body }, S);
ok(/border-left:4px/.test(r.html) && r.html.includes(">Terms &amp; Conditions<"), "box with heading");
ok(r.html.includes(">1.<") && r.html.includes(">2.<") && r.html.includes(">3.<"), "numbered points (auto number for dash)");
ok(r.html.includes("Credit can&#39;t be withdrawn,<br>only used for trading."), "continuation line joins its point");
const box = r.html.slice(r.html.indexOf("border-left:4px")), after = box.slice(box.indexOf("</table></td></tr></table>"));
ok(after.includes("The X team"), "sign-off stays outside the box");
const ex = renderEmail({ subject: "s", body: "Hi,\n\n{{terms}}\nEligibility:\n1. New clients\n{{/terms}}\n\nMore text\n\nThe X team" }, S);
ok(/border-left:4px/.test(ex.html) && ex.html.includes(">Eligibility<") && !ex.html.includes("{{"), "explicit markers + sub-heading");
ok(ex.text.includes("TERMS AND CONDITIONS") && !ex.text.includes("{{/terms}}"), "plain-text part is clean");
const t = renderEmail({ subject: "s", body: "Hi,\n\nT&Cs\n1. <b>x</b> https://x.test/terms." }, S);
ok(t.html.includes("&lt;b&gt;") && t.html.includes('href="https://x.test/terms"'), "escaped, links kept");
// forgiving headings
const hasBox = b => /border-left:4px/.test(renderEmail({ subject: "s", body: b + "\n\nThe X team" }, S).html);
for (const h of ["*Terms & Conditions*", "TERMS AND CONDITIONS:-", "T&C (Joining bonus)", "Bonus terms:", "TnC", "📌 Terms and Conditions", "Terms & Condition", "**T&Cs apply:**", "Terms of the campaign"])
  ok(hasBox("Hi,\n\nBonus added.\n\n" + h + "\n1. One per client\n2. No withdrawal"), "heading: " + h);
ok(hasBox("Hi,\n\nTerms & Conditions: One bonus per client and no withdrawal of credit.\nAbuse cancels the bonus."), "heading with first point on the same line");
ok(!hasBox("Hi,\n\nTerms and conditions apply to all bonuses we offer."), "sentence is not a heading");
ok(!hasBox("Hi,\n\nBonus added. T&C apply"), "lone T&C apply line is not a box");
ok(hasBox("Hi,\n\nTerms and Conditions\n\n(1) One per client\n(2) No withdrawal\ni) Abuse cancels"), "blank line after heading, (1) and i) points");
console.log(`✔ email T&C box: ${n} checks passed`);
// saving a template keeps its line breaks (they used to become spaces, so edited emails came out as one paragraph)
{
  const { createCRM, createMemoryStore } = require("../lib/core.js");
  const store = createMemoryStore(); store.transaction = fn => fn();
  const crm = createCRM({ store, hashPassword: p => "x:" + p, verifyPassword: (p, h) => h === "x:" + p, random: k => new Uint8Array(require("crypto").randomBytes(k)) });
  const A = crm.saveUser(crm.SYSTEM, { name: "Admin", username: "admin", role: "admin", password: "Strong-pass-123", must_change_password: false });
  const t = { id: "tpl_bonus_joining", channel: "email", name: "Bonus: joining bonus credited", subject: "Your bonus", body: "Hi {{first_name}},\n\nWelcome to {{company}}.\n\n{{button:Open the client area|https://x.test/portal/}}\n\nThe {{company}} team" };
  const body = t.body.replace("\n\nThe {{company}} team", "") + "\r\n\r\nTerms & Conditions\r\n1. Min withdrawal $30\u2028" + "2. Valid 14 days\r\n\r\nThe {{company}} team";
  const saved = crm.saveTemplate(A, Object.assign({}, t, { body })).body;
  ok(saved.includes("Hi {{first_name}},\n\nWelcome") && saved.includes("\n1. Min withdrawal $30\n2. Valid 14 days") && !saved.includes("\r"), "line breaks kept on save");
  const html = renderEmail(crm.previewTemplate(A, { subject: t.subject, body: saved }), {}).html;
  ok(/border-left:4px/.test(html) && html.includes(">Open the client area</a>") && html.includes(">2.<"), "saved template previews with button and terms box");
  console.log(`✔ email T&C box + template save: ${n} checks passed`);
}
