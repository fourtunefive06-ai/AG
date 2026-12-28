// Telegram Bot API client (no dependencies). The token is passed in on every call and never logged.
// TELEGRAM_API_BASE lets tests point at a stand-in server.
"use strict";
const base = () => (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/+$/, "");

async function call(token, method, params, timeoutMs = 15000) {
  if (!token) throw new Error("The Telegram bot isn't connected.");
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try {
    r = await fetch(`${base()}/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params || {}), signal: ctl.signal });
  } catch (e) { throw new Error(e.name === "AbortError" ? "Telegram didn't answer in time." : "Can't reach Telegram: " + e.message); }
  finally { clearTimeout(t); }
  let d = {}; try { d = await r.json(); } catch (e) { /* not JSON */ }
  if (!d.ok) { const e = new Error(d.description || "Telegram refused the request (" + r.status + ")."); e.code = d.error_code || r.status; e.retry_after = d.parameters && d.parameters.retry_after; throw e; }
  return d.result;
}

// Send actions one by one, at most ~20 a second (Telegram's broadcast limit is about 30/s). onFail(action, error) for each refusal.
async function sendAll(token, actions, onFail, gapMs = 50) {
  let ok = 0, failed = 0;
  for (const a of actions || []) {
    try { await call(token, a.method, a.params); ok++; }
    catch (e) {
      if (e.retry_after) { await new Promise(r => setTimeout(r, (e.retry_after + 1) * 1000)); try { await call(token, a.method, a.params); ok++; continue; } catch (e2) { e = e2; } }
      failed++; if (onFail) try { onFail(a, e); } catch (x) { /* ignore */ }
    }
    if (gapMs) await new Promise(r => setTimeout(r, gapMs));
  }
  return { ok, failed };
}

module.exports = { call, sendAll };
