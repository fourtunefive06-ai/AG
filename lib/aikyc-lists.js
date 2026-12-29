"use strict";
/* Look-ups for the AI onboarding check, from the free lists that tools/aikyc-lists-update.js downloads every day:
   sanctions names, the country of an internet address, and data-centre / VPN ranges. Loaded on first use, reloaded when the files change. */
const fs = require("fs"), path = require("path");
const { fold, nameMatch } = require("./aikyc.js");
const DIR = () => process.env.AIKYC_DIR || "/var/lib/absel/lists";
const cache = {};
function load(name, parse) {
  const f = path.join(DIR(), name); let st; try { st = fs.statSync(f); } catch (e) { return null; }
  const c = cache[name]; if (c && c.mtime === st.mtimeMs) return c.data;
  try { const data = parse(fs.readFileSync(f, "utf8")); cache[name] = { mtime: st.mtimeMs, data, at: new Date(st.mtimeMs).toISOString() }; return data; } catch (e) { return null; }
}
const ipNum = ip => { const m = String(ip || "").match(/^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/); return m ? ((+m[1]) * 16777216 + (+m[2]) * 65536 + (+m[3]) * 256 + (+m[4])) : null; };

// { country: "IN" | null, datacenter: true|false|null, known: bool }
function ipInfo(ip) {
  const n = ipNum(ip); if (n === null) return { country: null, datacenter: null, known: false };
  const geo = load("ipcountry.csv", t => { const s = [], e = [], c = []; for (const l of t.split("\n")) { const [a, b, cc] = l.split(","); if (cc) { s.push(+a); e.push(+b); c.push(cc); } } return { s: Float64Array.from(s), e: Float64Array.from(e), c }; });
  let country = null;
  if (geo) { let lo = 0, hi = geo.s.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (geo.s[mid] <= n) { if (geo.e[mid] >= n) { country = geo.c[mid]; break; } lo = mid + 1; } else hi = mid - 1; } }
  const dc = load("datacenter.txt", t => { const r = []; for (const l of t.split("\n")) { const m = l.trim().match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/); if (m) { const base = ipNum(m[1]), size = 2 ** (32 - +m[2]); r.push([base, base + size - 1]); } } r.sort((a, b) => a[0] - b[0]); return r; });
  let datacenter = null;
  if (dc) { datacenter = false; let lo = 0, hi = dc.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (dc[mid][0] <= n) { if (dc[mid][1] >= n) { datacenter = true; break; } lo = mid + 1; } else hi = mid - 1; } }
  return { country: country && country !== "ZZ" ? country : null, datacenter, known: !!geo };
}

// Possible sanctions matches for a person: same name both ways (spelling may differ), and date of birth not contradicting
function sanctions(fullName, dob) {
  const L = load("sanctions.json", t => { const j = JSON.parse(t); const idx = new Map(); j.entries.forEach((e, i) => { for (const nm of [e.n].concat(e.a || [])) for (const tok of fold(nm).split(" ")) if (tok.length > 2) { if (!idx.has(tok)) idx.set(tok, new Set()); idx.get(tok).add(i); } }); return { at: j.at, entries: j.entries, idx }; });
  if (!L) return { checked: false, matches: [] };
  const toks = fold(fullName).split(" ").filter(t => t.length > 2);
  const cand = new Set(); toks.forEach(t => (L.idx.get(t) || []).forEach(i => cand.add(i)));
  const year = dob ? dob.slice(0, 4) : null, matches = [];
  for (const i of cand) {
    const e = L.entries[i];
    for (const nm of [e.n].concat(e.a || [])) {
      const a = nameMatch(fullName, nm), b = nameMatch(nm, fullName);
      if (a.verdict !== "different" && b.verdict !== "different") {
        const dobOk = !year || !(e.d || []).length || e.d.some(d => d.slice(0, 4) === year);
        if (dobOk) { matches.push({ list: e.l, ref: e.r, name: e.n, dob: (e.d || [])[0] || "" }); break; }
      }
    }
    if (matches.length >= 5) break;
  }
  return { checked: true, list_date: L.at, matches };
}

function listsStatus() {
  const s = n => { try { return new Date(fs.statSync(path.join(DIR(), n)).mtimeMs).toISOString(); } catch (e) { return null; } };
  return { sanctions: s("sanctions.json"), ip_country: s("ipcountry.csv"), datacenter: s("datacenter.txt") };
}
module.exports = { ipInfo, sanctions, listsStatus };
