"use strict";
/* USD → INR market rate for UPI / Offline / Local bank transfer. Google doesn't offer its rate to other systems, so this reads
   free market-rate feeds that follow the same mid-market rate: open.er-api.com first, frankfurter.app (ECB) as fallback.
   Returns { rate, source } or throws. No key needed; the server refreshes it every hour. */
async function getJson(url, ms = 8000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal, headers: { accept: "application/json" } }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
async function usdInr() {
  const errs = [];
  try { const j = await getJson("https://open.er-api.com/v6/latest/USD"); const r = Number(j && j.rates && j.rates.INR); if (r > 10 && r < 1000) return { rate: r, source: "Market rate (open.er-api.com)" }; errs.push("open.er-api.com: no INR"); } catch (e) { errs.push("open.er-api.com: " + e.message); }
  try { const j = await getJson("https://api.frankfurter.app/latest?from=USD&to=INR"); const r = Number(j && j.rates && j.rates.INR); if (r > 10 && r < 1000) return { rate: r, source: "ECB reference rate (frankfurter.app)" }; errs.push("frankfurter.app: no INR"); } catch (e) { errs.push("frankfurter.app: " + e.message); }
  throw new Error("No INR rate: " + errs.join("; "));
}
module.exports = { usdInr };
