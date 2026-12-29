/**
 * Free reference lists for the AI onboarding check, refreshed by a daily timer on our server:
 *   - sanctions: UN Security Council consolidated list + US OFAC SDN list (official, public)
 *   - country of an internet address: DB-IP "IP to Country Lite" (free, CC BY 4.0, https://db-ip.com)
 *   - data-centre / VPN address ranges: X4BNet lists_vpn (free, MIT)
 * Writes into AIKYC_DIR (default /var/lib/absel/lists). A list that fails to download keeps its last good copy.
 *   node tools/aikyc-lists-update.js
 */
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const DIR = process.env.AIKYC_DIR || "/var/lib/absel/lists";
fs.mkdirSync(DIR, { recursive: true });
const get = async (url, ms = 120000) => { const r = await fetch(url, { headers: { "User-Agent": "absel-crm" }, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(url + " → HTTP " + r.status); return Buffer.from(await r.arrayBuffer()); };
const save = (name, data) => { const f = path.join(DIR, name), t = f + ".tmp"; fs.writeFileSync(t, data); fs.renameSync(t, f); };
const xmlText = s => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

async function sanctions() {
  const out = [];
  // UN consolidated list (individuals): names, aliases, dates of birth
  const un = (await get("https://scsanctions.un.org/resources/xml/en/consolidated.xml")).toString("utf8");
  for (const m of un.matchAll(/<INDIVIDUAL>([\s\S]*?)<\/INDIVIDUAL>/g)) {
    const b = m[1], tag = t => { const x = b.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return x ? xmlText(x[1]) : ""; };
    const name = [tag("FIRST_NAME"), tag("SECOND_NAME"), tag("THIRD_NAME"), tag("FOURTH_NAME")].filter(Boolean).join(" ");
    const dobs = [...b.matchAll(/<DATE>(\d{4}-\d{2}-\d{2})<\/DATE>|<YEAR>(\d{4})<\/YEAR>/g)].map(x => x[1] || x[2]);
    const aliases = [...b.matchAll(/<ALIAS_NAME>([\s\S]*?)<\/ALIAS_NAME>/g)].map(x => xmlText(x[1])).filter(x => x && x.length > 3);
    if (name) out.push({ n: name, a: aliases.slice(0, 8), d: dobs.slice(0, 4), l: "UN", r: tag("REFERENCE_NUMBER") });
  }
  // OFAC SDN (individuals): "LAST, First" in column 2, type in column 3
  const sdn = (await get("https://www.treasury.gov/ofac/downloads/sdn.csv")).toString("latin1");
  for (const line of sdn.split(/\r?\n/)) {
    const cols = []; let cur = "", q = false;
    for (const ch of line) { if (ch === '"') q = !q; else if (ch === "," && !q) { cols.push(cur); cur = ""; } else cur += ch; }
    cols.push(cur);
    if ((cols[2] || "").trim().toLowerCase() !== "individual") continue;
    const raw = (cols[1] || "").trim(), [last, first] = raw.split(",").map(s => (s || "").trim());
    const dob = ((cols[11] || "").match(/DOB (\d{1,2} \w{3} \d{4}|\d{4})/) || [])[1];
    if (raw) out.push({ n: [first, last].filter(Boolean).join(" "), a: [], d: dob ? [/^\d{4}$/.test(dob) ? dob : new Date(dob + " UTC").toISOString().slice(0, 10)] : [], l: "OFAC", r: (cols[0] || "").trim() });
  }
  if (out.length < 1000) throw new Error("sanctions lists look too short (" + out.length + ")");
  save("sanctions.json", JSON.stringify({ at: new Date().toISOString(), entries: out }));
  return out.length;
}

async function geoip() {
  const d = new Date(), months = [0, 1].map(k => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - k, 1)); return x.toISOString().slice(0, 7); });
  let gz = null, err;
  for (const m of months) { try { gz = await get(`https://download.db-ip.com/free/dbip-country-lite-${m}.csv.gz`, 300000); break; } catch (e) { err = e; } }
  if (!gz) throw err;
  // keep IPv4 only, as "start,end,CC" numbers (compact and fast to search)
  const rows = [];
  for (const line of zlib.gunzipSync(gz).toString("utf8").split("\n")) {
    const [a, b, c] = line.split(","); if (!c || a.includes(":")) continue;
    const n = ip => ip.split(".").reduce((s, o) => s * 256 + (+o), 0);
    rows.push(n(a) + "," + n(b) + "," + c.trim());
  }
  if (rows.length < 100000) throw new Error("country list looks too short");
  save("ipcountry.csv", rows.join("\n"));
  return rows.length;
}

async function vpn() {
  const txt = (await get("https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt")).toString("utf8");
  const n = txt.split("\n").filter(l => /^\d+\.\d+\.\d+\.\d+\/\d+$/.test(l.trim())).length;
  if (n < 1000) throw new Error("VPN list looks too short");
  save("datacenter.txt", txt);
  return n;
}

(async () => {
  for (const [name, fn] of [["sanctions", sanctions], ["ip country", geoip], ["data centres / VPN", vpn]]) {
    try { console.log(`✔ ${name}: ${await fn()} entries`); }
    catch (e) { console.error(`✖ ${name}: ${e.message} (kept the last copy)`); process.exitCode = 1; }
  }
})();
