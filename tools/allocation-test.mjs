// Lead allocation tools: uploads update existing leads instead of creating duplicates, only untouched leads move
// between agents, bulk take-back / move / share, find leads from a pasted list, merge all duplicates.
// Memory store only: nothing is sent and no database is touched.
//   node tools/allocation-test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
const require = createRequire(import.meta.url);
const { createCRM, createMemoryStore } = require("../lib/core.js");

let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };
const throws = (fn, re, m) => { try { fn(); } catch (e) { ok(re.test(e.message), m + " (got: " + e.message + ")"); return; } assert.fail(m + ": no error"); };
function world() {
  const store = createMemoryStore(); store.transaction = fn => fn(); let clock = Date.parse("2026-12-03T08:00:00Z");
  const crm = createCRM({ store, now: () => new Date(clock), hashPassword: p => "h:" + p, verifyPassword: (p, h) => h === "h:" + p, hashToken: t => "t:" + t, random: n => new Uint8Array(n).map(() => Math.floor(Math.random() * 256)), onQueue: () => {}, mt5Mode: () => "manual", unsubscribeUrl: () => "" });
  crm.ensureDefaults();
  const mk = (role, name, accepts = false) => Object.assign({ role }, crm.saveUser(crm.SYSTEM, { name, username: name.toLowerCase().replace(/\W/g, ""), password: "Zebra-Mango-7741", role, email: name.toLowerCase().replace(/\W/g, "") + "@example.test", accepts_leads: accepts }));
  const w = { store, crm, step: ms => { clock += ms; } };
  w.admin = mk("admin", "Admin One"); w.mgr = mk("manager", "Sales Manager"); w.dana = mk("agent", "Dana Agent"); w.omar = mk("agent", "Omar Agent"); w.lina = mk("agent", "Lina Agent"); w.mkt = mk("marketing", "Marketing One");
  return w;
}
let seq = 0;
const row = (o = {}) => { seq++; return Object.assign({ first_name: "Amina", last_name: "Bello" + seq, email: `amina${seq}@example.test`, dial_code: "+971", phone: "50" + String(1000000 + seq), country: "United Kingdom" }, o); };
const leadsOf = (w, id) => w.store.all("leads").filter(l => l.owner_id === id);

/* ---------- Case 1: upload the same leads again to give them to an agent ---------- */
{
  const w = world(); const rows = Array.from({ length: 6 }, () => row());
  const first = w.crm.importLeads(w.admin, rows, { batch: "Dubai list" });
  ok(first.created === 6 && leadsOf(w, null).length === 6, "first upload: 6 leads in the unassigned pool");
  const plan = w.crm.importLeads(w.admin, rows.map(r => Object.assign({}, r, { city: "Dubai" })), { owner_id: w.dana.id, batch: "Dubai list – Dana", dry_run: true });
  ok(plan.created === 0 && plan.existing === 6 && plan.assigned === 6 && w.store.all("leads").length === 6 && leadsOf(w, w.dana.id).length === 0, "preview: 6 existing will be assigned, nothing changed yet");
  const res = w.crm.importLeads(w.admin, rows.map(r => Object.assign({}, r, { city: "Dubai" })), { owner_id: w.dana.id, batch: "Dubai list – Dana" });
  ok(res.created === 0 && res.updated === 6 && res.assigned === 6, "second upload: no new leads, 6 updated and assigned");
  ok(w.store.all("leads").length === 6 && !w.store.all("leads").some(l => l.duplicate_of), "no duplicates created");
  ok(leadsOf(w, w.dana.id).length === 6, "all 6 now with Dana");
  ok(w.store.all("leads").every(l => l.city === "Dubai" && l.batches.includes("Dubai list") && l.batches.includes("Dubai list – Dana")), "empty fields filled; both uploads remembered");
  ok(w.crm.listLeads(w.admin, { batch: "Dubai list – Dana", stage: "" }).total === 6, "Leads list filters by upload");
  const notes = w.store.all("notifications").filter(n => n.user_id === w.dana.id);
  ok(notes.length === 1 && /6 leads assigned to you/.test(notes[0].text), "Dana gets one summary notification, not one per lead");
  ok(w.store.all("messages").length === 0, "no welcome messages for uploaded leads");
}
{
  // existing leads with another agent: only untouched ones move
  const w = world(); const rows = Array.from({ length: 5 }, () => row());
  w.crm.importLeads(w.admin, rows, { owner_id: w.omar.id });
  const [a, b, c, d] = rows.map(r => w.store.all("leads").find(l => l.email === r.email));
  w.crm.logCall(w.omar, a.id, { outcome: "no_answer" });                                                    // called
  w.crm.createTask(w.omar, b.id, { type: "call", title: "Call back", due_at: new Date(Date.now() + 864e5).toISOString() }); // follow-up booked
  w.crm.addNote(w.omar, c.id, "Interested in gold, call Monday");                                           // agent note
  const dl = w.store.get("leads", d.id); dl.stage = "registered"; dl.client_id = "C-x"; w.store.put("leads", dl); // registered
  const res = w.crm.importLeads(w.admin, rows, { owner_id: w.dana.id, batch: "Reassign" });
  ok(res.assigned === 1 && res.moved_from_others === 1, "only the untouched lead moved to Dana");
  ok(res.kept.length === 4 && ["Called / spoken to", "Follow-up booked", "Agent notes or messages", "Registered / KYC"].every(r => res.kept.some(k => k.reason === r)), "the 4 worked leads stay with Omar, each with its reason");
  ok(leadsOf(w, w.omar.id).length === 4 && leadsOf(w, w.dana.id).length === 1, "Omar keeps 4, Dana gets 1");
  ok(w.store.all("notifications").some(n => n.user_id === w.omar.id && /1 uncalled lead was taken back/.test(n.text)), "Omar is told one untouched lead moved");
}
{
  // skip / repeat modes, repeats inside the file, bad rows
  const w = world(); const rows = Array.from({ length: 3 }, () => row());
  w.crm.importLeads(w.admin, rows);
  const skip = w.crm.importLeads(w.admin, rows, { owner_id: w.dana.id, existing: "skip" });
  ok(skip.skipped === 3 && leadsOf(w, w.dana.id).length === 0 && w.store.all("leads").length === 3, "skip: existing leads untouched");
  const rep = w.crm.importLeads(w.admin, rows, { existing: "repeat" });
  ok(rep.created === 3 && w.store.all("leads").filter(l => l.duplicate_of).length === 3, "repeat: old behaviour (repeat leads)");
  const w2 = world(); const r1 = row();
  const res = w2.crm.importLeads(w2.admin, [r1, Object.assign({}, r1, { last_name: "Again" }), row({ phone: "", country: "" })]);
  ok(res.created === 1 && res.in_file_repeats === 1 && res.failed.length === 1, "the same person twice in a file is created once; bad rows reported");
}
{
  // take back the agent's untouched leads, then give a new list
  const w = world(); const old = Array.from({ length: 4 }, () => row());
  w.crm.importLeads(w.admin, old, { owner_id: w.dana.id });
  const called = w.store.all("leads").find(l => l.email === old[0].email); w.crm.logCall(w.dana, called.id, { outcome: "no_answer" });
  const fresh = Array.from({ length: 5 }, () => row());
  const plan = w.crm.importLeads(w.admin, fresh, { owner_id: w.dana.id, take_back: true, dry_run: true });
  ok(plan.took_back === 3 && plan.created === 5 && leadsOf(w, w.dana.id).length === 4, "preview: 3 untouched would be taken back, 5 new given");
  const res = w.crm.importLeads(w.admin, fresh, { owner_id: w.dana.id, take_back: true, batch: "Fresh" });
  const dana = leadsOf(w, w.dana.id);
  ok(res.took_back === 3 && dana.length === 6 && dana.some(l => l.id === called.id) && dana.filter(l => l.batches && l.batches.includes("Fresh")).length === 5, "Dana now has the 5 new leads plus the one she called; the 3 untouched went to the pool");
  ok(leadsOf(w, null).length === 3, "3 in the pool");
}

/* ---------- Case 2: take back / move / share leads ---------- */
{
  const w = world(); const rows = Array.from({ length: 10 }, () => row());
  w.crm.importLeads(w.admin, rows, { owner_id: w.dana.id, batch: "B1" });
  const ls = rows.map(r => w.store.all("leads").find(l => l.email === r.email));
  w.crm.logCall(w.dana, ls[0].id, { outcome: "no_answer" }); w.crm.addNote(w.dana, ls[1].id, "spoke briefly");
  throws(() => w.crm.bulkReassign(w.dana, { filter: { owner: w.dana.id }, action: "pool" }), /Only sales managers/, "agents can't move leads in bulk");
  const plan = w.crm.bulkReassign(w.mgr, { filter: { owner: w.dana.id, stage: "" }, action: "pool", dry_run: true });
  ok(plan.matched === 10 && plan.movable === 8 && plan.moved === 8 && plan.protected["Called / spoken to"] === 1 && plan.protected["Agent notes or messages"] === 1 && leadsOf(w, w.dana.id).length === 10, "preview: 8 of 10 can move, 2 protected, nothing changed");
  ok(w.crm.listLeads(w.mgr, { owner: w.dana.id, movable: "1", stage: "" }).total === 8, "Leads list: 'Untouched (can move)' filter shows the same 8");
  const r = w.crm.bulkReassign(w.mgr, { filter: { owner: w.dana.id, stage: "" }, action: "pool" });
  ok(r.moved === 8 && leadsOf(w, w.dana.id).length === 2 && leadsOf(w, null).length === 8, "8 taken back to the pool, Dana keeps her 2 worked leads");
  const sp = w.crm.bulkReassign(w.mgr, { filter: { owner: "none", stage: "" }, action: "split", agents: [w.omar.id, w.lina.id] });
  ok(sp.moved === 8 && leadsOf(w, w.omar.id).length === 4 && leadsOf(w, w.lina.id).length === 4, "pool shared evenly: 4 and 4");
  // sharing between the current agent and another: half stays, half moves
  const w3 = world(); w3.crm.importLeads(w3.admin, Array.from({ length: 12 }, () => row()), { owner_id: w3.dana.id });
  const half = w3.crm.bulkReassign(w3.mgr, { filter: { owner: w3.dana.id, stage: "" }, action: "split", agents: [w3.dana.id, w3.omar.id] });
  ok(half.moved === 6 && leadsOf(w3, w3.dana.id).length === 6 && leadsOf(w3, w3.omar.id).length === 6, "share between Dana and Omar: Dana keeps 6, Omar gets 6");
  const three = w3.crm.bulkReassign(w3.mgr, { filter: { stage: "" }, action: "split", agents: [w3.dana.id, w3.omar.id, w3.lina.id] });
  ok(three.moved === 4 && [w3.dana, w3.omar, w3.lina].every(a => leadsOf(w3, a.id).length === 4), "then across three agents: 4 each, only 4 leads move");
  const ag = w.crm.bulkReassign(w.mgr, { ids: leadsOf(w, w.lina.id).map(l => l.id).slice(0, 2), action: "agent", to: w.dana.id });
  ok(ag.moved === 2 && leadsOf(w, w.dana.id).length === 4, "selected leads given to one agent");
  throws(() => w.crm.bulkReassign(w.mgr, { ids: [ls[2].id], action: "agent", to: w.mkt.id }), /active sales team member/, "can't give leads to a non-sales user");
  throws(() => w.crm.bulkReassign(w.mgr, { ids: [ls[2].id], action: "split", agents: [] }), /at least one agent/, "split needs agents");
  ok(w.crm.listBatches(w.mgr).some(b => b.name === "B1" && b.leads === 10), "uploads listed with their lead counts");
}
{
  // find leads from a pasted list
  const w = world(); const rows = [row({ email: "Sara.K@Example.test", dial_code: "+971", phone: "501234567" }), row(), row()];
  w.crm.importLeads(w.admin, rows);
  const ref = w.store.all("leads").find(l => l.email === rows[2].email).reference;
  const r = w.crm.findLeadsByList(w.mgr, `+971 50 123 4567\nsara.k@example.TEST, ${ref.toLowerCase()}\n${rows[1].email}\n+44 7700 900000\nnobody@example.test`);
  ok(r.found === 3 && r.not_found_count === 2 && r.not_found.includes("nobody@example.test"), "phones (any format), emails (any case) and references found; misses listed");
}

/* ---------- merge all duplicates ---------- */
{
  const w = world(); const rows = Array.from({ length: 4 }, () => row());
  w.crm.importLeads(w.admin, rows, { owner_id: w.dana.id });
  const orig = w.store.all("leads").find(l => l.email === rows[0].email); w.crm.logCall(w.dana, orig.id, { outcome: "no_answer" });
  w.crm.importLeads(w.admin, rows, { existing: "repeat" });
  ok(w.crm.duplicateGroups(w.mgr).length === 4, "4 duplicate groups from an old-style upload");
  const plan = w.crm.mergeAllDuplicates(w.mgr, { dry_run: true });
  ok(plan.merged_groups === 4 && plan.leads_removed === 4 && w.store.all("leads").length === 8, "preview: 4 groups, 4 records to merge, nothing changed");
  const r = w.crm.mergeAllDuplicates(w.mgr, {});
  ok(r.merged_groups === 4 && w.store.all("leads").length === 4 && w.crm.duplicateGroups(w.mgr).length === 0, "merged in one go: 4 leads left, no duplicates");
  ok(w.store.all("activities").some(a => a.lead_id === orig.id && a.type === "call"), "call history kept on the merged lead");
  // two client-area accounts in one group → left for a manual check
  const w2 = world(); const x = row(); w2.crm.importLeads(w2.admin, [x]); w2.crm.importLeads(w2.admin, [x], { existing: "repeat" });
  w2.store.all("leads").forEach((l, i) => { l.client_id = "C-" + i; w2.store.put("leads", l); });
  const r2 = w2.crm.mergeAllDuplicates(w2.mgr, {});
  ok(r2.manual === 1 && r2.merged_groups === 0 && w2.store.all("leads").length === 2, "a group with two client-area accounts is left for a manual check");
  throws(() => w2.crm.mergeAllDuplicates(w2.dana, {}), /Only sales managers/, "agents can't merge");
}
console.log(`✔ Lead allocation: ${passed} checks passed (uploads update instead of duplicating, only untouched leads move, take back / move / share, find from a list, merge all duplicates)`);
