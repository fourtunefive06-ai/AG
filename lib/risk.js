"use strict";
/* Risk Centre engine (Absel Markets "Risk activity detection" requirements, Dec 2026).
   Detects and reports only: it never closes trades, changes accounts or rejects payments. A person decides.
   Pure functions over a snapshot of CRM data (no store access), so every rule can be tested with the PDF's own cases.
   Each rule returns hits {rule, severity, client_id, key, title, evidence[], values{}, account_ids[], related[]}
   or a "not checked" note when the data it needs is missing (never a silent pass).
   Not in this phase (need new data): P2 (LP quotes), P6 (economic calendar), P7 (LP quotes), L4 (copy trading), M3 (wallets). */

const DAY = 864e5, HOUR = 3600e3;
const TRADE = [0, 1], CLOSING = [1, 2, 3];

// Every number editable in Settings › Risk rules; severity is the default (some rules raise it, e.g. P1 at 85%).
const RULES = {
  P1: { group: "Trading", name: "Toxic flow", explain: "Wins far too often over a month: the broker loses on almost every trade.", sev: "Medium", when: "Every few minutes",
    params: { days: [30, "Look back", "days"], min_positions: [30, "Positions at least", ""], win_rate: [70, "Win rate at least", "%"], min_profit: [300, "Net profit at least", "USD"], high_win_rate: [85, "High from win rate", "%"] } },
  P3: { group: "Trading", name: "High-frequency trading", explain: "Many positions opened in a very short time, typical of robots.", sev: "Watch", when: "Every few minutes",
    params: { count: [10, "Positions at least", ""], seconds: [60, "Within", "sec"], days: [7, "Look back", "days"] } },
  P4: { group: "Trading", name: "Scalping", explain: "Most trades are closed within seconds for small gains.", sev: "Watch", when: "Every few minutes",
    params: { days: [7, "Look back", "days"], min_closed: [10, "Closed positions at least", ""], hold: [60, "Held under", "sec"], share: [50, "Share at least", "%"] } },
  P5: { group: "Trading", name: "Weekend gap trading", explain: "Opens just before the Friday close and closes in profit just after the Sunday open, betting on the price gap.", sev: "Medium", when: "Every few minutes",
    params: { days: [30, "Look back", "days"], before: [60, "Opened within … before Friday close", "min"], after: [60, "Closed within … after Sunday open", "min"], times: [2, "Times at least", ""], close_utc: [21, "Friday close (UTC hour)", "h"], open_utc: [22, "Sunday open (UTC hour)", "h"] } },
  P8: { group: "Trading", name: "Swap arbitrage", explain: "Earns mainly from overnight swap rather than price moves.", sev: "Medium", when: "Every few minutes",
    params: { days: [30, "Look back", "days"], min_swap: [50, "Swap earned at least", "USD"], share: [50, "Swap share of profit at least", "%"], positions: [3, "Positions held overnight at least", ""] } },
  L1: { group: "Linked accounts", name: "Cross-account hedging", explain: "Buys on one account and sells on a linked one at the same time, so one side always wins (often to farm bonuses or rebates).", sev: "High", when: "Every few minutes",
    params: { seconds: [60, "Opened within", "sec"], ratio: [70, "Smaller side at least", "% of larger"], times: [3, "Times at least", ""], days: [30, "Look back", "days"] } },
  L2: { group: "Linked accounts", name: "Duplicate identity", explain: "Two client records share a phone, email, bank or UPI account, or name and date of birth.", sev: "High", when: "Every few minutes", params: {} },
  L3: { group: "Linked accounts", name: "Shared IP address", explain: "Different clients log in from the same IP address. Ignored for busy IPs (offices, mobile networks).", sev: "Watch", when: "At every sign-in",
    params: { days: [7, "Within", "days"], max_clients: [5, "Ignore IPs used by more than", "clients"] } },
  B1: { group: "Bonus and rebate", name: "Bonus abuse", explain: "Takes a bonus, makes a quick profit and asks to withdraw. High when the client is also linked to another account.", sev: "Medium", when: "On every withdrawal",
    params: { days: [7, "Withdrawal within … of the bonus", "days"], min_profit: [0, "Profit above", "USD"] } },
  B2: { group: "Bonus and rebate", name: "Negative balance abuse", explain: "An account went below zero (the broker absorbs the loss), often to restart with a new deposit.", sev: "Medium", when: "Every few minutes",
    params: { min_amount: [1, "Below zero by at least", "USD"] } },
  B3: { group: "Bonus and rebate", name: "Rebate abuse", explain: "A partner earns rebates from their own or linked accounts, or from very short trades held back by the IB checks.", sev: "Medium", when: "Every few minutes",
    params: { days: [30, "Look back", "days"], lines: [5, "Held-back rebate lines at least", ""], share: [30, "Or share at least", "%"] } },
  M1: { group: "Money", name: "Withdrawals above deposits", explain: "The client has taken out (or is asking for) more than they ever put in.", sev: "Watch", when: "On every withdrawal",
    params: { margin: [0, "Above deposits by more than", "USD"] } },
  M2: { group: "Money", name: "Withdrawal without trading", explain: "Money goes in and straight back out with almost no trading (possible money laundering or card abuse).", sev: "High", when: "On every withdrawal",
    params: { min_deposit: [100, "Deposit at least", "USD"], days: [7, "Within", "days"], share: [80, "Asked back at least", "%"], lots_per_100: [0.01, "Lots per $100 below", ""] } },
  M4: { group: "Money", name: "Payout to another person", explain: "The bank account holder's name doesn't match the client's KYC name.", sev: "High", when: "On every withdrawal", params: {} },
  R1: { group: "Account risk", name: "High leverage use", explain: "Open positions are very large compared with the money in the account.", sev: "Watch", when: "Every few minutes",
    params: { ratio: [300, "Exposure at least … × equity", "×"] } },
  R2: { group: "Account risk", name: "Low margin level", explain: "Margin level is close to stop-out: the account can be wiped out by a small move.", sev: "Watch", when: "Every few minutes",
    params: { level: [200, "Margin level below", "%"] } },
  R3: { group: "Account risk", name: "Equity jump", explain: "Equity rose sharply today, not counting deposits and withdrawals.", sev: "Watch", when: "Every few minutes",
    params: { jump: [20, "Rise at least", "%"], min_gain: [100, "And at least", "USD"] } },
  R4: { group: "Account risk", name: "Concentration in one symbol", explain: "Almost all open exposure is on a single symbol.", sev: "Watch", when: "Every few minutes",
    params: { share: [80, "Share at least", "%"], min_lots: [5, "And lots at least", ""] } },
  R5: { group: "Account risk", name: "Oversized trades or martingale", explain: "A trade far above the client's normal size, or doubling the size after each loss.", sev: "Watch", when: "Every few minutes",
    params: { size_x: [5, "Trade size at least … × usual", "×"], losses: [4, "Losses in a row at least", ""], factor: [1.8, "Each next size at least … ×", "×"], days: [30, "Look back", "days"] } },
  S1: { group: "Security", name: "Account takeover", explain: "A sign-in from a new IP and device, then a password, 2-step or payout change, then a withdrawal within 48 hours.", sev: "High", when: "On every withdrawal",
    params: { hours: [48, "Withdrawal within", "hours"] } },
  S2: { group: "Security", name: "Manual credit, then payout", explain: "Money added by hand in MT5 (not from a deposit, bonus or IB payout), then a withdrawal soon after.", sev: "High", when: "On every withdrawal",
    params: { days: [14, "Withdrawal within", "days"] } },
};
const LATER = { P2: "Latency arbitrage (needs LP quote data)", P6: "News trading (needs an economic calendar)", P7: "Off-market prices (needs LP quote data)", L4: "Group trading (needs a copy-trading follower list)", M3: "Many clients into one wallet (no client wallets in the CRM)" };
const SEV_W = { High: 3, Medium: 2, Watch: 1 };

const num = v => Number(v) || 0;
const r2 = n => Math.round(n * 100) / 100;
const usd = n => (n < 0 ? "-$" : "$") + Math.abs(r2(n)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tIso = ms => new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const baseSymbol = s => { let x = String(s || "").toUpperCase().replace(/[^A-Z0-9].*$/, ""); if (/^[A-Z]{6}[A-Z]{1,3}$/.test(x)) x = x.slice(0, 6); return x; };
const nameTokens = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").split(/\s+/).filter(w => w.length >= 2);
// "Ramesh Kumar Patel" vs "PATEL RAMESH": match (2 words in common). "Suresh Shah": no match.
function namesMatch(a, b) {
  const A = new Set(nameTokens(a)), B = nameTokens(b); if (!A.size || !B.length) return null;
  const common = B.filter(w => A.has(w)).length;
  return common >= 2 || (common >= 1 && (A.size === 1 || B.length === 1));
}
const privateIp = ip => !ip || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|::ffff:127\.|fc|fd)/i.test(ip);

/* ---------- positions from MT5 deals (by position ID) ---------- */
function positionsOf(deals, centLogins) {
  const by = new Map();
  for (const d of deals) {
    if (!TRADE.includes(d.action) || d.missing_at || !d.position_id) continue;
    const k = d.login + ":" + d.position_id; let p = by.get(k);
    if (!p) { p = { login: d.login, position_id: d.position_id, account_id: d.account_id, client_id: d.client_id, symbol: baseSymbol(d.symbol), side: null, lots: 0, open: null, close: null, net: 0, swap: 0, closed_lots: 0 }; by.set(k, p); }
    const k100 = centLogins && centLogins.has(d.login) ? 100 : 1, t = Date.parse(d.time);
    p.net += (num(d.profit) + num(d.commission) + num(d.swap)) / k100; p.swap += num(d.swap) / k100;
    if (d.entry === 0) { if (p.open == null || t < p.open) { p.open = t; p.side = d.action; p.price = d.price; } p.lots += num(d.lots); }
    if (CLOSING.includes(d.entry)) { p.closed_lots += num(d.lots); if (p.close == null || t > p.close) p.close = t; }
    if (!p.account_id && d.account_id) p.account_id = d.account_id; if (!p.client_id && d.client_id) p.client_id = d.client_id;
  }
  const out = [];
  for (const p of by.values()) { if (p.open == null) continue; p.closed = p.close != null && p.closed_lots >= p.lots - 1e-6; p.hold = p.closed ? (p.close - p.open) / 1000 : null; p.net = r2(p.net); p.swap = r2(p.swap); out.push(p); }
  return out.sort((a, b) => a.open - b.open);
}

/* ---------- links between clients ---------- */
// strong: same phone, email, payout account (bank/UPI), KYC document number, or name + date of birth
// weak: same IP within N days (IPs used by more than max_clients clients are ignored)
function linksOf(D, p) {
  const strong = new Map(), weak = new Map(); // client_id -> Map(other -> [reasons])
  const add = (m, a, b, why) => { if (a === b) return; for (const [x, y] of [[a, b], [b, a]]) { if (!m.has(x)) m.set(x, new Map()); const r = m.get(x); if (!r.has(y)) r.set(y, new Set()); r.get(y).add(why); } };
  const groupBy = (items, keyFn, why, m) => { const g = new Map(); items.forEach(x => { const k = keyFn(x); if (!k) return; if (!g.has(k)) g.set(k, new Set()); g.get(k).add(x.id); }); g.forEach((ids, k) => { const l = [...ids]; if (l.length < 2 || l.length > 20) return; for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) add(m, l[i], l[j], why(k)); }); };
  const C = D.clients;
  groupBy(C, x => { const d = String(x.phone || "").replace(/\D/g, ""); return d.length >= 7 ? String(x.dial_code || "").replace(/\D/g, "") + d.slice(-10) : ""; }, k => "same phone ••" + k.slice(-4), strong);
  groupBy(C, x => String(x.email || "").toLowerCase().replace(/\+[^@]*@/, "@").replace(/\.(?=[^@]*@gmail\.com$)/g, ""), () => "same email", strong);
  groupBy(C, x => x.kyc_doc_no ? String(x.kyc_doc_no).toUpperCase().replace(/\W/g, "") : "", () => "same KYC document number", strong);
  groupBy(C, x => x.dob && nameTokens(x.first_name + " " + x.last_name).length ? nameTokens(x.first_name + " " + x.last_name).sort().join(" ") + "|" + x.dob : "", () => "same name and date of birth", strong);
  const payKey = pay => { const f = pay.pay_fields || {}; if (f.account_number) return "acct:" + String(f.account_number).replace(/\D/g, ""); if (f.upi_id) return "upi:" + String(f.upi_id).toLowerCase(); return pay.payout_details ? "det:" + String(pay.payout_details).toLowerCase().replace(/\s+/g, "") : ""; };
  const payItems = []; D.payments.filter(x => x.type === "withdrawal" && x.client_id).forEach(x => { const k = payKey(x); if (k && k.length > 8) payItems.push({ id: x.client_id, k }); });
  groupBy(payItems.map(x => ({ id: x.id, k: x.k })), x => x.k, k => k.startsWith("upi:") ? "same UPI ID" : "same bank account", strong);
  // weak: IPs
  const since = D.now - p.L3.days * DAY, ipClients = new Map();
  C.forEach(x => [{ ip: x.signup_ip, at: x.created_at }].concat(x.logins || []).forEach(g => { if (!g || privateIp(g.ip) || (g.at && Date.parse(g.at) < since)) return; if (!ipClients.has(g.ip)) ipClients.set(g.ip, new Set()); ipClients.get(g.ip).add(x.id); }));
  const busy = new Set();
  ipClients.forEach((ids, ip) => { if (ids.size > p.L3.max_clients) { busy.add(ip); return; } const l = [...ids]; for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) add(weak, l[i], l[j], "same IP " + ip); });
  return { strong, weak, ipClients, busy };
}

/* ---------- the rules ---------- */
function run(D, cfg) {
  const now = D.now, p = cfg.params, on = c => cfg.on[c] !== false, hits = [], notChecked = [];
  const clients = new Map(D.clients.map(x => [x.id, x]));
  const accounts = new Map(D.accounts.map(a => [a.id, a])), accByLogin = new Map(D.accounts.filter(a => a.login).map(a => [a.login, a]));
  const cent = new Set(D.accounts.filter(a => /cent/i.test(a.type || "") || /cent/i.test(a.group || "")).map(a => a.login));
  const pos = positionsOf(D.deals, cent);
  const pOf = (rule, a) => { const g = a && a.group && cfg.groups[a.group] && cfg.groups[a.group][rule]; return g ? Object.assign({}, p[rule], g) : p[rule]; };
  const name = x => x ? (x.first_name + " " + x.last_name).trim() : "client";
  const hit = (h) => { if (!h.client_id || !clients.has(h.client_id)) return; hits.push(Object.assign({ account_ids: [], related: [], values: {} }, h)); };
  const byClient = new Map(); pos.forEach(q => { const a = accByLogin.get(q.login); const cid = q.client_id || (a && a.client_id); if (!cid) return; q.client_id = cid; if (!byClient.has(cid)) byClient.set(cid, []); byClient.get(cid).push(q); });
  const links = linksOf(D, p);
  const L = { strong: links.strong, weak: links.weak };

  /* P1 toxic flow */
  if (on("P1")) byClient.forEach((ps, cid) => { const a = accounts.get(ps[0].account_id), P = pOf("P1", a); const c = ps.filter(q => q.closed && q.close >= now - P.days * DAY); if (c.length < P.min_positions) return;
    const wins = c.filter(q => q.net > 0).length, rate = wins / c.length * 100, net = r2(c.reduce((s, q) => s + q.net, 0));
    if (rate >= P.win_rate && net >= P.min_profit) hit({ rule: "P1", severity: rate >= P.high_win_rate ? "High" : "Medium", client_id: cid, key: "P1:" + cid, account_ids: [...new Set(c.map(q => q.account_id).filter(Boolean))],
      title: `${Math.round(rate)}% wins on ${c.length} positions, ${usd(net)} in ${P.days} days`, values: { positions: c.length, wins, win_rate: r2(rate), net },
      evidence: [`${wins} of ${c.length} closed positions won (${Math.round(rate)}%; limit ${P.win_rate}%, High from ${P.high_win_rate}%)`, `Net profit incl. commission and swap: ${usd(net)} (limit ${usd(P.min_profit)})`, `Positions at least ${P.min_positions}; look back ${P.days} days`] }); });
  /* P3 HFT */
  if (on("P3")) byClient.forEach((ps, cid) => { const P = pOf("P3", accounts.get(ps[0].account_id)); const o = ps.filter(q => q.open >= now - P.days * DAY).map(q => q.open).sort((a, b) => a - b); let best = 0, at = 0;
    for (let i = 0, j = 0; i < o.length; i++) { while (o[i] - o[j] > P.seconds * 1000) j++; if (i - j + 1 > best) { best = i - j + 1; at = o[j]; } }
    if (best >= P.count) hit({ rule: "P3", severity: "Watch", client_id: cid, key: "P3:" + cid, title: `${best} positions opened within ${P.seconds} seconds`, values: { count: best, from: new Date(at).toISOString() },
      evidence: [`${best} positions opened from ${tIso(at)} within ${P.seconds} s (limit ${P.count} in ${P.seconds} s)`] }); });
  /* P4 scalping */
  if (on("P4")) byClient.forEach((ps, cid) => { const P = pOf("P4", accounts.get(ps[0].account_id)); const c = ps.filter(q => q.closed && q.close >= now - P.days * DAY); if (c.length < P.min_closed) return;
    const fast = c.filter(q => q.hold < P.hold).length, share = fast / c.length * 100;
    if (share >= P.share) hit({ rule: "P4", severity: "Watch", client_id: cid, key: "P4:" + cid, title: `${fast} of ${c.length} positions (${Math.round(share)}%) held under ${P.hold} s`, values: { closed: c.length, fast, share: r2(share) },
      evidence: [`${c.length} closed positions in ${P.days} days (limit ${P.min_closed})`, `${fast} held under ${P.hold} s = ${Math.round(share)}% (limit ${P.share}%)`] }); });
  /* P5 weekend gap */
  if (on("P5")) byClient.forEach((ps, cid) => { const P = pOf("P5", accounts.get(ps[0].account_id)); const ok = ps.filter(q => { if (!q.closed || q.close < now - P.days * DAY || !(q.net > 0)) return false;
      const o = new Date(q.open), c = new Date(q.close); if (o.getUTCDay() !== 5) return false; const fri = Date.UTC(o.getUTCFullYear(), o.getUTCMonth(), o.getUTCDate(), P.close_utc);
      const sun = fri + (2 * 24 - P.close_utc + P.open_utc) * HOUR; return q.open >= fri - P.before * 60e3 && q.open <= fri && q.close >= sun && q.close <= sun + P.after * 60e3 && c.getUTCDay() === 0; });
    if (ok.length >= P.times) hit({ rule: "P5", severity: "Medium", client_id: cid, key: "P5:" + cid, title: `${ok.length} weekend gap trades in profit`, values: { count: ok.length, net: r2(ok.reduce((s, q) => s + q.net, 0)) },
      evidence: [`${ok.length} positions opened in the last ${P.before} min before the Friday close and closed in profit within ${P.after} min of the Sunday open (limit ${P.times})`, `Net: ${usd(ok.reduce((s, q) => s + q.net, 0))}`] }); });
  /* P8 swap arbitrage */
  if (on("P8")) byClient.forEach((ps, cid) => { const P = pOf("P8", accounts.get(ps[0].account_id)); const c = ps.filter(q => q.closed && q.close >= now - P.days * DAY && q.swap > 0 && q.hold > 6 * 3600);
    if (c.length < P.positions) return; const swap = r2(c.reduce((s, q) => s + q.swap, 0)), net = r2(c.reduce((s, q) => s + q.net, 0));
    if (swap >= P.min_swap && net > 0 && swap / net * 100 >= P.share) hit({ rule: "P8", severity: "Medium", client_id: cid, key: "P8:" + cid, title: `${usd(swap)} from swap = ${Math.round(swap / net * 100)}% of profit`, values: { swap, net, positions: c.length },
      evidence: [`${c.length} positions held overnight earned ${usd(swap)} swap (limit ${usd(P.min_swap)})`, `Swap is ${Math.round(swap / net * 100)}% of net profit ${usd(net)} (limit ${P.share}%)`] }); });
  /* L1 cross-account hedging */
  if (on("L1")) { const P = p.L1, recent = pos.filter(q => q.open >= now - P.days * DAY && q.client_id), pairs = new Map();
    const linkOf = (a, b) => L.strong.get(a) && L.strong.get(a).has(b) ? ["strong", [...L.strong.get(a).get(b)]] : (L.weak.get(a) && L.weak.get(a).has(b) ? ["weak", [...L.weak.get(a).get(b)]] : null);
    for (let i = 0; i < recent.length; i++) for (let j = i + 1; j < recent.length; j++) { const x = recent[i], y = recent[j]; if (y.open - x.open > P.seconds * 1000) break;
      if (x.client_id === y.client_id || x.symbol !== y.symbol || x.side === y.side) continue; const big = Math.max(x.lots, y.lots), small = Math.min(x.lots, y.lots); if (!big || small / big * 100 < P.ratio) continue;
      const lk = linkOf(x.client_id, y.client_id); if (!lk) continue; const k = [x.client_id, y.client_id].sort().join("|"); if (!pairs.has(k)) pairs.set(k, { link: lk, list: [] }); pairs.get(k).list.push([x, y]); }
    pairs.forEach((v, k) => { if (v.list.length < P.times) return; const [a, b] = k.split("|"), sev = v.link[0] === "strong" ? "High" : "Medium";
      const lines = v.list.slice(0, 5).map(([x, y]) => `${new Date(x.open).toISOString().slice(5, 16).replace("T", " ")} ${x.symbol}: ${x.side === 0 ? "buy" : "sell"} ${x.lots} on ${x.login} vs ${y.side === 0 ? "buy" : "sell"} ${y.lots} on ${y.login}, ${Math.round(Math.abs(y.open - x.open) / 1000)} s apart`);
      [[a, b], [b, a]].forEach(([me, other]) => hit({ rule: "L1", severity: sev, client_id: me, key: "L1:" + [me, other].join("|"), title: `${v.list.length} opposite trades with ${name(clients.get(other))} (${v.link[0]} link)`, values: { times: v.list.length, other, link: v.link[0] },
        related: [{ kind: "client", id: other, label: name(clients.get(other)) + " (" + v.link[1].join(", ") + ")" }],
        evidence: [`${v.list.length} pairs in ${P.days} days (limit ${P.times}), opened within ${P.seconds} s, smaller side ≥ ${P.ratio}% of the larger`].concat(lines, [`${v.link[0] === "strong" ? "Strong" : "Weak"} link: ${v.link[1].join(", ")}`]) })); }); }
  /* L2 duplicate identity */
  if (on("L2")) L.strong.forEach((others, me) => others.forEach((why, other) => hit({ rule: "L2", severity: "High", client_id: me, key: "L2:" + [me, other].join("|"), title: `Shares ${[...why].join(", ")} with ${name(clients.get(other))}`, values: { other, reasons: [...why] },
    related: [{ kind: "client", id: other, label: name(clients.get(other)) + " · " + (clients.get(other) || {}).email }], evidence: [...why].map(w => "Strong link: " + w + " with " + name(clients.get(other))) })));
  /* L3 shared IP */
  if (on("L3")) L.weak.forEach((others, me) => others.forEach((why, other) => { if (L.strong.get(me) && L.strong.get(me).has(other)) return;
    hit({ rule: "L3", severity: "Watch", client_id: me, key: "L3:" + [me, other].join("|"), title: `Same IP as ${name(clients.get(other))} in the last ${p.L3.days} days`, values: { other, ips: [...why].map(w => w.replace("same IP ", "")) },
      related: [{ kind: "client", id: other, label: name(clients.get(other)) }], evidence: [...why].map(w => w.replace("same IP", "Same IP address") + ` (used by ${links.ipClients.get(w.replace("same IP ", "")).size} clients; ignored above ${p.L3.max_clients})`) }); }));
  /* B2 negative balance */
  if (on("B2")) D.accounts.filter(a => a.kind === "live" && a.client_id && a.balance != null && num(a.balance) <= -pOf("B2", a).min_amount).forEach(a => hit({ rule: "B2", severity: "Medium", client_id: a.client_id, key: "B2:" + a.id, account_ids: [a.id],
    title: `Account ${a.login} is below zero: ${usd(num(a.balance) / (cent.has(a.login) ? 100 : 1))}`, values: { balance: num(a.balance) }, evidence: [`Balance ${usd(num(a.balance) / (cent.has(a.login) ? 100 : 1))} on ${a.login} (limit: below zero by ${usd(pOf("B2", a).min_amount)})`, "Check for a new deposit or a new account after the loss"] }));
  /* B3 rebate abuse */
  if (on("B3")) { const P = p.B3; D.partners.filter(x => x.client_id).forEach(pt => { const lines = D.commissions.filter(l => l.partner_id === pt.id && Date.parse(l.created_at) >= now - P.days * DAY && l.kind === "lot"); if (!lines.length) return;
    const held = lines.filter(l => ["own", "short", "fingerprint"].includes(l.hold_code)), share = held.length / lines.length * 100; if (held.length < P.lines && share < P.share) return; if (!held.length) return;
    const by = c => held.filter(l => l.hold_code === c).length;
    hit({ rule: "B3", severity: "Medium", client_id: pt.client_id, key: "B3:" + pt.id, title: `Partner ${pt.code}: ${held.length} rebate lines held back (${Math.round(share)}%)`, values: { held: held.length, lines: lines.length, share: r2(share) },
      evidence: [`${held.length} of ${lines.length} rebate lines in ${P.days} days held back (limit ${P.lines} lines or ${P.share}%)`, `Own accounts: ${by("own")} · very short trades: ${by("short")} · linked to the partner (same IP or payout): ${by("fingerprint")}`] }); }); }
  /* R1–R4 open risk from MT5 account data */
  D.accounts.filter(a => a.kind === "live" && a.status === "open" && a.client_id).forEach(a => {
    const eq = num(a.equity), mg = num(a.margin), lev = num(a.leverage), open = D.positions.filter(q => q.login === a.login);
    if (on("R1")) { const P = pOf("R1", a); if (a.margin == null || a.equity == null || !lev) notChecked.push({ rule: "R1", client_id: a.client_id, account_id: a.id, why: "MT5 hasn't sent margin/equity for " + a.login + " yet" });
      else if (eq > 0 && mg > 0) { const x = mg * lev / eq; if (x >= P.ratio) hit({ rule: "R1", severity: "Watch", client_id: a.client_id, key: "R1:" + a.id, account_ids: [a.id], title: `Exposure ${Math.round(x)}× equity on ${a.login}`, values: { ratio: r2(x), equity: eq },
        evidence: [`Margin ${usd(mg)} × leverage 1:${lev} ≈ ${usd(mg * lev)} exposure on ${usd(eq)} equity = ${Math.round(x)}× (limit ${P.ratio}×)`] }); } }
    if (on("R2")) { const P = pOf("R2", a), ml = num(a.margin_level); if (mg > 0 && ml > 0 && ml < P.level) hit({ rule: "R2", severity: "Watch", client_id: a.client_id, key: "R2:" + a.id, account_ids: [a.id], title: `Margin level ${Math.round(ml)}% on ${a.login}`, values: { margin_level: ml },
      evidence: [`Margin level ${Math.round(ml)}% (limit below ${P.level}%), equity ${usd(eq)}, margin ${usd(mg)}`] }); }
    if (on("R3")) { const P = pOf("R3", a), s = a.risk_day; if (s && s.day === new Date(now).toISOString().slice(0, 10) && a.equity != null) { const base = num(s.equity) + num(s.flow), gain = eq - base;
      if (base > 0 && gain >= P.min_gain && gain / base * 100 >= P.jump) hit({ rule: "R3", severity: "Watch", client_id: a.client_id, key: "R3:" + a.id + ":" + s.day, account_ids: [a.id], title: `Equity up ${Math.round(gain / base * 100)}% today on ${a.login}`, values: { start: num(s.equity), flow: num(s.flow), now: eq },
        evidence: [`Start of day ${usd(num(s.equity))}, deposits/withdrawals today ${usd(num(s.flow))}, now ${usd(eq)}`, `Rise ${usd(gain)} = ${Math.round(gain / base * 100)}% (limits ${P.jump}% and ${usd(P.min_gain)})`] }); } }
    if (on("R4") && open.length) { const P = pOf("R4", a), tot = open.reduce((s, q) => s + num(q.lots), 0), per = new Map(); open.forEach(q => per.set(baseSymbol(q.symbol), (per.get(baseSymbol(q.symbol)) || 0) + num(q.lots)));
      const [sym, lots] = [...per.entries()].sort((x, y) => y[1] - x[1])[0]; if (tot > 0 && lots >= P.min_lots && lots / tot * 100 >= P.share) hit({ rule: "R4", severity: "Watch", client_id: a.client_id, key: "R4:" + a.id, account_ids: [a.id], title: `${Math.round(lots / tot * 100)}% of open lots on ${sym} (${r2(lots)} lots)`, values: { symbol: sym, lots: r2(lots), share: r2(lots / tot * 100) },
        evidence: [`${r2(lots)} of ${r2(tot)} open lots on ${sym} = ${Math.round(lots / tot * 100)}% (limits ${P.share}% and ${P.min_lots} lots)`] }); }
  });
  /* R5 oversized / martingale */
  if (on("R5")) byClient.forEach((ps, cid) => { const P = pOf("R5", accounts.get(ps[0].account_id)), rec = ps.filter(q => q.open >= now - P.days * DAY); if (rec.length < 5) return;
    const sizes = rec.map(q => q.lots).sort((a, b) => a - b), med = sizes[Math.floor(sizes.length / 2)], big = rec.filter(q => med > 0 && q.lots >= P.size_x * med && q.open >= now - 2 * DAY);
    if (big.length) hit({ rule: "R5", severity: "Watch", client_id: cid, key: "R5:size:" + cid, title: `Trade of ${big[big.length - 1].lots} lots = ${r2(big[big.length - 1].lots / med)}× the usual ${med}`, values: { lots: big[big.length - 1].lots, usual: med },
      evidence: [`${big.length} position(s) at least ${P.size_x}× the usual size (${med} lots, median of ${rec.length} positions in ${P.days} days)`].concat(big.slice(-3).map(q => `${q.symbol} ${q.lots} lots on ${q.login}, ${tIso(q.open)}`)) });
    const bySym = new Map(); rec.filter(q => q.closed).forEach(q => { if (!bySym.has(q.symbol)) bySym.set(q.symbol, []); bySym.get(q.symbol).push(q); });
    bySym.forEach((list, sym) => { let run = [list[0]]; for (let i = 1; i <= list.length; i++) { const q = list[i], prev = run[run.length - 1];
      if (q && prev.net < 0 && q.lots >= prev.lots * P.factor) run.push(q); else { const losses = run.filter(z => z.net < 0).length;
        if (run.length >= P.losses && losses >= P.losses - 1) hit({ rule: "R5", severity: "Watch", client_id: cid, key: "R5:mart:" + cid + ":" + sym, title: `Martingale on ${sym}: ${run.map(z => z.lots).join(" → ")} after losses`, values: { symbol: sym, sizes: run.map(z => z.lots) },
          evidence: [`${sym}: ${run.map(z => z.lots).join(" → ")} lots, each next ≥ ${P.factor}× after a loss (limit ${P.losses} times)`] }); run = q ? [q] : []; } } }); });
  return { hits, notChecked, positions: pos, links };
}

/* ---------- withdrawal check (M1, M2, M4, B1, S1, S2): runs when a withdrawal is requested and before approval ---------- */
function withdrawalCheck(D, cfg, pay, linked) {
  const p = cfg.params, on = c => cfg.on[c] !== false, out = [], x = D.clients.find(c => c.id === pay.client_id); if (!x) return out;
  const amt = num(pay.amount), at = Date.parse(pay.created_at) || D.now;
  const mine = D.payments.filter(q => q.client_id === x.id), deps = mine.filter(q => q.type === "deposit" && q.status === "completed"), wds = mine.filter(q => q.type === "withdrawal" && q.id !== pay.id);
  const deposited = r2(deps.reduce((s, q) => s + num(q.amount), 0)), paid = r2(wds.filter(q => q.status === "completed").reduce((s, q) => s + num(q.amount), 0));
  const res = (rule, status, text, extra = {}) => out.push(Object.assign({ rule, name: RULES[rule].name, status, severity: status === "alert" ? (extra.severity || RULES[rule].sev) : null, text }, extra));
  if (on("M1")) { const tot = r2(paid + amt), P = p.M1; tot > deposited + P.margin ? res("M1", "alert", `Deposits ${usd(deposited)}; paid withdrawals ${usd(paid)} + this ${usd(amt)} = ${usd(tot)}`) : res("M1", "pass", `Deposits ${usd(deposited)}; paid ${usd(paid)} + this ${usd(amt)} = ${usd(tot)}. Not above.`); }
  if (on("M2")) { const P = p.M2, recent = deps.filter(q => Date.parse(q.completed_at || q.created_at) >= at - P.days * DAY && num(q.amount) >= P.min_deposit);
    if (!recent.length) res("M2", "pass", `No deposit of ${usd(P.min_deposit)}+ in the ${P.days} days before.`);
    else { const dep = recent.reduce((s, q) => s + num(q.amount), 0), since = Math.min(...recent.map(q => Date.parse(q.completed_at || q.created_at)));
      const lots = r2(D.deals.filter(d => d.client_id === x.id && TRADE.includes(d.action) && CLOSING.includes(d.entry) && Date.parse(d.time) >= since).reduce((s, d) => s + num(d.lots), 0)), need = r2(dep / 100 * P.lots_per_100);
      amt / dep * 100 >= P.share && lots < need ? res("M2", "alert", `${usd(dep)} deposited since ${tIso(since).slice(0, 10)}; ${usd(amt)} (${Math.round(amt / dep * 100)}%) asked back; ${lots} lots traded, ${need} needed (limits ${P.share}%, ${P.lots_per_100} lot per $100)`)
        : res("M2", "pass", `${usd(dep)} deposited recently; ${lots} lots traded (needed ${need} if ${P.share}%+ is asked back).`); } }
  if (on("M4")) { const f = pay.pay_fields || {}, holder = f.account_name || f.name || "", kyc = (x.first_name + " " + x.last_name).trim();
    if (!holder) res("M4", "not_checked", pay.method_kind === "upi" ? "UPI doesn't show the account holder's name: check it in the UPI app before paying." : "No account holder name on this request (free-text bank details).");
    else { const m = namesMatch(kyc, holder); m ? res("M4", "pass", `Account holder “${holder}” matches KYC name “${kyc}”.`) : res("M4", "alert", `Account holder “${holder}” doesn't match KYC name “${kyc}”.`); } }
  if (on("B1")) { const P = p.B1, bon = D.ops.filter(o => o.campaign_id && o.status === "done" && o.client_id === x.id && Date.parse(o.done_at || o.created_at) >= at - P.days * DAY);
    if (!bon.length) res("B1", "pass", `No bonus credited in the ${P.days} days before.`);
    else { const from = Math.min(...bon.map(o => Date.parse(o.done_at || o.created_at))), profit = r2(D.deals.filter(d => d.client_id === x.id && TRADE.includes(d.action) && Date.parse(d.time) >= from).reduce((s, d) => s + num(d.profit) + num(d.commission) + num(d.swap), 0));
      profit > P.min_profit ? res("B1", "alert", `Bonus ${usd(bon.reduce((s, o) => s + num(o.amount), 0))} on ${tIso(from).slice(0, 10)}; realised profit since ${usd(profit)}; withdrawal within ${P.days} days${linked ? "; also linked to another account (High)" : ""}`, { severity: linked ? "High" : "Medium" })
        : res("B1", "pass", `Bonus credited recently but no profit since (${usd(profit)}).`); } }
  if (on("S1")) { const P = p.S1, from = at - P.hours * HOUR, logs = (x.logins || []).filter(g => g.outcome === "ok"), prior = logs.filter(g => Date.parse(g.at) < from), recent = logs.filter(g => Date.parse(g.at) >= from && Date.parse(g.at) <= at);
    if (!logs.length) res("S1", "not_checked", "No sign-in history for this client yet.");
    else { const seenIp = new Set(prior.map(g => g.ip)), seenUa = new Set(prior.map(g => g.ua)), fresh = prior.length ? recent.filter(g => !seenIp.has(g.ip) && !seenUa.has(g.ua)) : [];
      const changes = (x.security_events || []).filter(e => Date.parse(e.at) >= from && Date.parse(e.at) <= at).map(e => e.what);
      const payKey = q => { const f = q.pay_fields || {}; return f.account_number || f.upi_id || String(q.payout_details || "").toLowerCase().replace(/\s+/g, ""); };
      const newPayout = payKey(pay) && !wds.some(q => payKey(q) === payKey(pay)); if (newPayout && wds.length) changes.push("new payout details");
      fresh.length && changes.length ? res("S1", "alert", `Sign-in from a new IP and device (${fresh[0].ip}) on ${tIso(Date.parse(fresh[0].at))}, then ${changes.join(", ")}, then this withdrawal within ${P.hours} h`)
        : res("S1", "pass", fresh.length ? `New sign-in device, but no password, 2-step or payout change before this withdrawal.` : `No sign-in from a new IP and device in the ${P.hours} h before.`); } }
  if (on("S2")) { const P = p.S2, man = D.ops.filter(o => o.kind === "money" && o.direction === "in" && !o.campaign_id && !o.payment_id && !o.ib_payout_id && o.status === "done" && o.client_id === x.id && Date.parse(o.done_at || o.created_at) >= at - P.days * DAY);
    man.length ? res("S2", "alert", `${man.length} manual ${man.map(o => o.type).join("/")} credit(s) of ${usd(man.reduce((s, o) => s + num(o.amount), 0))} in MT5 in the ${P.days} days before (by ${[...new Set(man.map(o => o.by_name || o.requested_by || "staff"))].join(", ")}), no proof attached`)
      : res("S2", "pass", `No manual MT5 credit in the ${P.days} days before.`); }
  return out;
}

function defaults() { const params = {}, on = {}; Object.entries(RULES).forEach(([k, r]) => { params[k] = Object.fromEntries(Object.entries(r.params).map(([n, v]) => [n, v[0]])); on[k] = true; }); return { params, on, groups: {} }; }

module.exports = { RULES, LATER, SEV_W, run, withdrawalCheck, positionsOf, linksOf, namesMatch, baseSymbol, defaults };
