/* Sends the MT5 account actions the core has prepared and reports each result back to the core.
   Our system never moves money in MT5: there is no balance, credit or trade action here (lib/mt5.js refuses them too).
   - create_account: two different strong passwords generated here; only the main one goes to the core (shown once to the
     client). The investor password is never stored or logged. The account carries the comment "ABSEL <request id>".
     If MT5's answer is lost (timeout, dropped connection) nothing is sent again blindly: the group is searched for a user
     with that comment; found → linked, not found → failed so operations can retry. A retry searches first too.
   - leverage: update the user in MT5 (non-money field). */
"use strict";
const crypto = require("crypto");
const MAX_LOGIN_TRIES = 200;

// 10–12 characters with lower case, upper case, a digit and one of #@!$% (cryptographically random)
function strongPassword(len = 12) {
  const sets = ["abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "#@!$%"], letters = sets.slice(0, 3).join(""), pick = s => s[crypto.randomInt(s.length)];
  len = Math.max(10, Math.min(12, len));
  const chars = sets.map(pick); while (chars.length < len) chars.push(pick(letters)); // exactly one special character
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}
// Errors before anything reached MT5 are definite failures; a timeout or a dropped connection after sending is unknown
const isUnknown = e => !!(e.timeout || (e.network && /ECONNRESET|EPIPE|socket hang up|closed the connection/i.test(String(e.code || "") + " " + e.message)));
// MT5's answer in plain words for operations
function plain(e, op) {
  const m = String(e.message || "");
  if (e.range) return m; // already says which login and range
  if (e.notConfigured) return "MT5 isn't set up on the server (MT5_SERVER, MT5_MANAGER_LOGIN, MT5_WEBAPI_PASSWORD).";
  if (e.network || e.timeout) return isUnknown(e) ? m : `MT5 server unreachable (${m}). Check the server or our IP whitelist, then retry.`;
  if (/group/i.test(m) && /invalid|not found|unknown|\b13 /i.test(m)) return `MT5 group “${op.group}” not found. Check the group name in Client area settings.`;
  if (/\b8 |access denied|no permission|not enough rights/i.test(m)) return `The MT5 manager has no permission for this (group “${op.group}”). Ask Absel Markets to check the manager's rights.`;
  if (/login.*(range|full|exhaust)|no free login|3004|already exists/i.test(m)) return "The MT5 login series is full or the login is taken. Ask Absel Markets for more logins in Absel Global's range.";
  if (/password/i.test(m)) return "MT5 refused the generated password (password policy). Ask Absel Markets for the server's password rules.";
  return m;
}
const toResult = (e, op) => ({ ok: false, error: plain(e, op || {}), retcode: e.retcode != null ? e.retcode : null, unknown: isUnknown(e), range: !!e.range });

// The account MT5 made for this request: a user in the group whose comment is "ABSEL <request id>"
async function findCreated(mt5, op) {
  const listed = await mt5.listLogins(op.group), taken = new Set((op.taken || []).map(String)); // the client's other accounts are never it
  const users = listed.logins.length ? await mt5.getUsersBatch(listed.logins.filter(l => !taken.has(String(l)))) : [];
  const byNew = (a, b) => String(b.registered_at).localeCompare(String(a.registered_at));
  const hit = users.filter(u => op.comment && u.comment === op.comment).sort(byNew)[0];
  if (hit) return hit;
  // some MT5 servers don't keep the comment: the same email (and name) registered since this request was sent is the one
  const since = Date.parse(op.since || 0) || 0;
  return users.filter(u => op.email && u.email && u.email.toLowerCase() === String(op.email).toLowerCase() && (!op.name || u.name === op.name) && (!u.registered_at || Date.parse(u.registered_at) >= since)).sort(byNew)[0] || null;
}

// Logins of our range still to try: after the highest one we know of, then from the start of the range
function* loginCandidates(mt5, used) {
  const { from, to } = mt5.cfg(), known = new Set(used.map(Number)), top = Math.max(from - 1, ...[...known].filter(l => l >= from && l <= to));
  for (let l = top + 1; l <= to; l++) if (!known.has(l)) yield l;
  for (let l = from; l <= top; l++) if (!known.has(l)) yield l;
}
// A login is free only when MT5 itself says "13 Not found". Any other error stops here, so nothing is created on a guess.
async function isFree(mt5, login) {
  try { await mt5.getUser(login); return false; } catch (e) { if (e.retcode === 13) return true; throw e; }
}
// Picks the login itself instead of leaving it to the manager's series (Login 0), which can be outside Absel Global's range.
// If another account took the login between the check and the create, MT5 answers 3004 and the next one is tried.
async function createInRange(mt5, used, fields) {
  const { from, to } = mt5.cfg(), rangeError = msg => Object.assign(new Error(msg), { range: true });
  if (!(from && to && from <= to)) throw rangeError("Set MT5_LOGIN_FROM and MT5_LOGIN_TO (the Absel Global login range) in .env. No account was created.");
  let tries = 0;
  for (const login of loginCandidates(mt5, used)) {
    if (++tries > MAX_LOGIN_TRIES) throw rangeError(`No free MT5 login found after checking ${MAX_LOGIN_TRIES} logins in ${from}–${to}. No account was created. Check the login series at Absel Markets.`);
    if (!(await isFree(mt5, login))) continue;
    try { return await mt5.createUser(Object.assign({ login }, fields)); } catch (e) { if (e.retcode !== 3004) throw e; }
  }
  throw rangeError(`Every MT5 login in ${from}–${to} is taken. No account was created. Ask Absel Markets for more logins in Absel Global's range.`);
}

// Runs one account action. Returns the core's answer.
async function execute({ mt5, crm, store }, op, o = {}) {
  let res = null, secret = null;
  try {
    if (op.kind === "create_account") {
      if (op.check_first || op.check_only) { const u = await findCreated(mt5, op); if (u) res = { ok: true, login: u.login, group: u.group, found_existing: true }; else if (op.check_only) return Object.assign({ checked: true, found: false }, store.transaction(() => crm.mt5OpNotFound(op.op_id))); }
      if (!res && op.reuse_login) {
        // a spare login (released duplicate): checked empty again, given this client's details and new passwords
        secret = strongPassword(12); let investor = strongPassword(11); while (investor === secret) investor = strongPassword(11);
        const chk = await mt5.emptyCheck(op.reuse_login);
        if (!chk.empty) { secret = null; res = { ok: false, error: `Spare login ${op.reuse_login} isn't empty (${chk.problems.join(", ")}). Nothing was changed. Remove it from the spare logins and approve again.` }; }
        else {
          await mt5.updateUser(op.reuse_login, { group: op.group, name: op.name, email: op.email, phone: op.phone, country: op.country, city: op.city, comment: op.comment, leverage: op.leverage }, { reuse: true });
          await mt5.changePassword(op.reuse_login, investor, "investor"); investor = null;
          const r = await mt5.changePassword(op.reuse_login, secret, "main");
          const u = await mt5.getUser(op.reuse_login);
          if (u.group !== op.group) { res = { ok: false, error: `MT5 didn't move spare login ${op.reuse_login} to ${op.group} (it is in ${u.group}). Check the manager's rights.` }; secret = null; }
          else res = { ok: true, login: String(op.reuse_login), group: u.group, reused: true, pw_verified: r.verified !== false ? (r.verified === null ? null : true) : false };
        }
      }
      if (!res) {
        secret = strongPassword(12); let investor = strongPassword(11); while (investor === secret) investor = strongPassword(11);
        try {
          const fields = { group: op.group, name: op.name, leverage: op.leverage, email: op.email, country: op.country, city: op.city, phone: op.phone, comment: op.comment, passMain: secret, passInvestor: investor };
          let u;
          if (op.demo_login) { // client demo: a login from the demo series; if MT5 already has it, the next one (at most 5 tries)
            for (let i = 0; ; i++) {
              try { u = await mt5.demoCreate(Object.assign({ login: op.demo_login }, fields)); break; }
              catch (e) { if (e.retcode !== 3004 || i >= 4) throw e; const next = store.transaction(() => crm.mt5DemoLoginTaken(op.op_id, op.demo_login, e.message)); if (!next) throw e; op.demo_login = next; }
            }
          } else u = await createInRange(mt5, crm.mt5UsedLogins(), fields);
          res = { ok: true, login: u.login, group: u.group };
          // client demo: the practice balance the client picked, as a balance deposit with comment "DEMO <login>"
          if (op.demo_login && op.demo_balance > 0) {
            try { const d = await mt5.demoDeposit(u.login, op.demo_balance, "DEMO " + u.login); res.demo_funded = op.demo_balance; res.demo_ticket = d && d.ticket; }
            catch (e) { res.demo_fund_error = String(e.message || e).slice(0, 200); }
          }
        } catch (e) {
          if (!isUnknown(e)) throw e;
          // the answer was lost: look for the account by its comment instead of creating another
          // if it's there, MT5 made it with the password generated above, so the client still gets it once
          await new Promise(r => setTimeout(r, o.searchDelayMs != null ? o.searchDelayMs : 1500));
          let u = null; try { u = await findCreated(mt5, op); } catch (e2) { res = { ok: false, unknown: true, error: `MT5 didn't answer (${e.message}) and couldn't be searched (${e2.message}). Retry searches MT5 before creating another.` }; }
          if (!u) secret = null;
          if (!res) res = u ? { ok: true, login: u.login, group: u.group, found_existing: true } : { ok: false, error: `MT5 didn't answer (${e.message}) and no account with comment “${op.comment}” is in ${op.group}, so none was created. You can retry.` };
        }
        investor = null;
      }
      // Ask MT5 whether the first password really works before anyone is given it. If MT5 didn't take it, set it
      // with the password command (which is verified), and if that fails too, give no password: operations resets it.
      if (res && res.ok && secret && !res.reused) {
        let ck = null; try { ck = op.demo_login ? await mt5.demoCheckPassword(res.login, secret) : await mt5.checkPassword(res.login, secret); } catch (e) { ck = undefined; }
        if (ck === true) res.pw_verified = true;
        else if (ck === false) {
          try { if (op.demo_login) { res.pw_verified = (await mt5.demoPasswords(res.login, secret, strongPassword(11))) !== false; } else { const r = await mt5.changePassword(res.login, secret, "main"); res.pw_verified = r.verified !== false; } res.pw_fixed = true; }
          catch (e) { secret = null; res.pw_verified = false; res.pw_problem = `MT5 didn't accept the first password and setting it failed (${e.message}). Use Change password.`; }
        } else res.pw_verified = null; // this MT5 server can't check passwords, or the check didn't answer
      }
    } else if (op.kind === "money") {
      // never sent twice: a retry, a "Check MT5 again" and a lost answer all look for the deal by its unique comment first
      const m = op.money || {}, look = () => mt5.findMoneyDeal(op.login, { type: m.type, amount: m.amount, comment: m.comment, since: op.since });
      if (op.check_first || op.check_only) {
        const f = await look();
        if (f.length) res = { ok: true, ticket: f[0].ticket, found_existing: true };
        else if (op.check_only) { const r = crm.mt5OpNotFound(op.op_id); return Object.assign({ checked: true }, r || {}); }
      }
      if (!res) {
        try { const r = await mt5.moneyOp(op.login, m); res = { ok: true, ticket: r.ticket }; }
        catch (e) {
          if (!isUnknown(e)) throw e;
          await new Promise(r => setTimeout(r, o.searchDelayMs != null ? o.searchDelayMs : 1500));
          let f = null; try { f = await look(); } catch (e2) { res = { ok: false, unknown: true, error: `MT5 didn't answer (${e.message}) and the deal couldn't be searched (${e2.message}). Check MT5 again searches before anything is resent.` }; }
          if (!res) res = f.length ? { ok: true, ticket: f[0].ticket, found_existing: true } : { ok: false, unknown: true, error: `MT5 didn't answer (${e.message}) and no deal with comment “${m.comment}” is visible yet. Use Check MT5 again; it searches before anything is resent.` };
        }
      }
    } else if (op.kind === "leverage") {
      await mt5.updateUser(op.login, { leverage: op.leverage }); res = { ok: true };
    } else res = { ok: false, error: "Unknown MT5 operation " + op.kind };
  } catch (e) { res = toResult(e, op); } // a login MT5 created outside our range stays a failure (already alerted): never linked
  const last = store.transaction(() => crm.mt5OpResult(op.op_id, res, secret));
  secret = null;
  return last;
}

module.exports = { execute, strongPassword, findCreated };
