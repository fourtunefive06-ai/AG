/**
 * Copy the whole CRM database from Neon (Postgres) into a SQLite file, for running on our own server.
 * Read-only on Neon: it only runs SELECTs, nothing is written or changed there.
 *
 *   SOURCE_DATABASE_URL='postgresql://…neon.tech/db?sslmode=require' node tools/pg-to-sqlite.js /var/lib/absel/crm.db [--replace]
 *
 * If SOURCE_DATABASE_URL isn't set, it asks for it (typed text is hidden). --replace keeps the old file as .before-copy.
 * Afterwards it counts the records in both and stops with an error if anything differs.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { neon } = require("../lib/pg.js");
const { loadAll, COLLECTIONS } = require("../lib/store-pg.js");

const file = process.argv[2], replace = process.argv.includes("--replace");
const schema = process.env.DATABASE_SCHEMA || process.env.DB_SCHEMA || "public";
if (!file) { console.error("Usage: node tools/pg-to-sqlite.js <target.db> [--replace]"); process.exit(1); }

function askHidden(q) {
  return new Promise(res => {
    process.stdout.write(q); const inp = process.stdin; let s = "";
    inp.setRawMode && inp.setRawMode(true); inp.resume(); inp.setEncoding("utf8");
    const on = ch => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") { inp.setRawMode && inp.setRawMode(false); inp.pause(); inp.removeListener("data", on); process.stdout.write("\n"); res(s.trim()); }
      else if (ch === "\u0003") process.exit(1);
      else if (ch === "\u007f") s = s.slice(0, -1); else s += ch;
    };
    inp.on("data", on);
  });
}

(async () => {
  const url = process.env.SOURCE_DATABASE_URL || await askHidden("Paste the Neon DATABASE_URL (hidden), then Enter: ");
  if (!/^postgres(ql)?:\/\//.test(url)) { console.error("✖ That isn't a postgresql:// address."); process.exit(1); }
  if (fs.existsSync(file)) {
    if (!replace) { console.error(`✖ ${file} already exists. Add --replace to overwrite it (the old one is kept as .before-copy).`); process.exit(1); }
    fs.copyFileSync(file, file + ".before-copy");
    for (const x of ["", "-wal", "-shm"]) try { fs.unlinkSync(file + x); } catch {}
  }
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });

  const sql = neon(url), T = c => `"${schema}"."${c}"`;
  const have = new Set((await sql.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = $1`, [schema])).map(r => r.table_name));
  const cols = COLLECTIONS.filter(c => have.has(c));
  console.log(`Reading ${cols.length} tables from Neon (schema ${schema})…`);
  const data = await loadAll(sql, T, cols);
  // the table's own row ids, in the same order loadAll read the rows (ORDER BY id): a record's JSON may lack or repeat its id
  const ids = await sql.batch(cols.map(col => ({ query: `SELECT id FROM ${T(col)} ORDER BY id` })));

  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  for (const c of COLLECTIONS) db.exec(`CREATE TABLE IF NOT EXISTS ${c} (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`);
  db.exec("BEGIN");
  let total = 0;
  for (const c of cols) {
    const ins = db.prepare(`INSERT INTO ${c} (id, data) VALUES (?, ?)`);
    const rowIds = (ids[cols.indexOf(c)] || []).map(x => String(x.id));
    if (rowIds.length !== data[c].length) throw new Error(`${c}: ${data[c].length} records but ${rowIds.length} ids (the live site was writing?)`);
    data[c].forEach((r, k) => { ins.run(rowIds[k], JSON.stringify(r)); total++; });
  }
  db.exec("COMMIT");

  // check: same number of records in every table, and Neon didn't change meanwhile
  const counts = await sql.batch(cols.map(c => ({ query: `SELECT count(*)::int AS n FROM ${T(c)}` })));
  const bad = [];
  cols.forEach((c, i) => { const a = Number(counts[i][0].n), b = db.prepare(`SELECT count(*) AS n FROM ${c}`).get().n; if (a !== b) bad.push(`${c}: Neon ${a}, copy ${b}`); });
  db.close();
  if (bad.length) { console.error("✖ Counts differ (was the live site still writing?):\n  " + bad.join("\n  ")); process.exit(2); }
  console.log(`✔ Copied ${total} records in ${cols.length} tables into ${file}. Counts match.`);
})().catch(e => { console.error("✖ " + e.message); process.exit(1); });
