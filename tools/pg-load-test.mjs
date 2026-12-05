// Start-up load in pieces: a database larger than Neon's 64 MB response limit still loads, completely.
// Uses a stand-in for Neon's SQL-over-HTTP that refuses any response over 64 MB. No real database is used.
//   node tools/pg-load-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
const require = createRequire(import.meta.url);
const { loadAll } = require("../lib/store-pg.js");

const LIMIT = 67108864;
let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };
function fakeNeon(tables) {
  const size = rows => Buffer.byteLength(JSON.stringify({ rows: rows.map(r => Object.values(r)) }));
  const check = rows => { if (size(rows) > LIMIT) throw new Error("Database error: response is too large (max is 67108864 bytes)"); return rows; };
  const run = (q, params = []) => {
    const t = (q.match(/FROM "public"\."(\w+)"/) || [])[1], rows = (tables[t] || []).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (/octet_length/.test(q)) return rows.map(r => ({ id: r.id, n: String(Buffer.byteLength(JSON.stringify(r))) }));
    let i = 0, lo = null, hi = null;
    if (/id > \$1/.test(q)) lo = params[i++];
    if (/id <= \$\d/.test(q)) hi = params[i++];
    return rows.filter(r => (lo === null || r.id > lo) && (hi === null || r.id <= hi)).map(r => ({ data: JSON.stringify(r) }));
  };
  const calls = { batch: 0, query: 0 };
  return { calls, async batch(list) { calls.batch++; const out = list.map(x => run(x.query, x.params)); check(out.flat()); return out; }, async query(q, p) { calls.query++; return check(run(q, p)); } };
}
const T = c => `"public"."${c}"`;
const doc = n => "data:image/jpeg;base64," + "A".repeat(n);

// ~130 MB: 30 KYC documents of ~4 MB, 50,000 activities, 5,000 leads
const tables = {
  files: Array.from({ length: 30 }, (_, i) => ({ id: "F" + String(i).padStart(4, "0"), kind: "kyc_id", data: doc(4.2e6) })),
  activities: Array.from({ length: 50000 }, (_, i) => ({ id: "A" + String(i).padStart(6, "0"), lead_id: "L" + (i % 5000), type: "call", data: { outcome: "no_answer", note: "x".repeat(60) } })),
  leads: Array.from({ length: 5000 }, (_, i) => ({ id: "L" + String(i).padStart(5, "0"), first_name: "Zoë \"quoted\"", country: "UAE" })),
  users: [], settings: [{ id: "main", company: "Absel Global" }],
};
const total = Object.values(tables).flat().reduce((s, r) => s + Buffer.byteLength(JSON.stringify(r)), 0);
ok(total > LIMIT * 1.8, `test data (${Math.round(total / 1048576)} MB) is well over the 64 MB limit`);

// the old way (one request for everything) fails exactly like the live server
const old = fakeNeon(tables);
await assert.rejects(() => old.batch(Object.keys(tables).map(c => ({ query: `SELECT data::text AS data FROM ${T(c)}` }))), /response is too large/);
passed++;

// the new way loads everything
const neon = fakeNeon(tables), logs = [];
const out = await loadAll(neon, T, Object.keys(tables), { log: { log: m => logs.push(m) } });
for (const c of Object.keys(tables)) {
  ok(out[c].length === tables[c].length, `${c}: all ${tables[c].length} rows loaded`);
  ok(JSON.stringify(out[c].map(r => r.id).sort()) === JSON.stringify(tables[c].map(r => r.id).sort()), `${c}: no row missed or loaded twice`);
}
ok(out.files[7].data === tables.files[7].data && out.leads[3].first_name === "Zoë \"quoted\"", "content identical (documents, quotes, unicode)");
ok(neon.calls.batch === 1 && neon.calls.query >= 7, `pieces under the limit (${neon.calls.query} requests)`);
ok(/loaded \d+ MB in \d+ requests/.test(logs[0]), "start-up log says how much was loaded");

// small database: one request per table, unchanged behaviour
const small = fakeNeon({ leads: tables.leads.slice(0, 10), users: [], settings: tables.settings });
const s2 = await loadAll(small, T, ["leads", "users", "settings"], { log: null });
ok(s2.leads.length === 10 && s2.users.length === 0 && s2.settings.length === 1 && small.calls.query === 2, "small database: 1 request per non-empty table");

// a row added after the size pass (with the highest id) is still loaded, because the last range is open above
{
  const t3 = { leads: tables.leads.slice(0, 100).map(r => Object.assign({}, r)) };
  const live = fakeNeon(t3), batch = live.batch.bind(live);
  live.batch = async list => { const r = await batch(list); t3.leads.push({ id: "L99999", first_name: "Late" }); return r; };
  const s3 = await loadAll(live, T, ["leads"], { log: null });
  ok(s3.leads.length === 101 && s3.leads.some(r => r.id === "L99999"), "a row written during start-up is not lost");
}
console.log(`✔ Start-up load in pieces: ${passed} checks passed (${Math.round(total / 1048576)} MB loaded under Neon's 64 MB per-request limit, nothing missed)`);
