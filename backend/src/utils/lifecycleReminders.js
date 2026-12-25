// Date-based reminders for tenders and the delivery lifecycle (BRD v2.2
// §7.4, §8.4). Runs hourly; each reminder is sent once (reminder_log).
//
//   Tenders   7, 3 and 1 day before closing (owner + people with open items);
//             overdue checklist items; deadline passed without submission;
//             bid security / certificate expiry 30, 7 and 1 day ahead.
//   UAT       7, 3 and 1 day before the target end (PM + QA); overdue cycles
//             escalate to the PM.
//   Warranty  90, 60, 30 and 7 days before the confirmed end.
//   AMC       90, 60, 30 and 7 days before the confirmed end or renewal due.
// The day lists can be changed with the env vars below (comma-separated).
const { pool } = require("../pool");
const { notify } = require("./notify");
const { localDateStr } = require("./recurrence");
const { dayDiff } = require("../lifecycle/rules");

const days = (name, fallback) => (process.env[name] ? process.env[name].split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0) : fallback);
const TENDER_DAYS = days("REMIND_TENDER_DAYS", [7, 3, 1]);
const EXPIRY_DAYS = days("REMIND_DOCUMENT_EXPIRY_DAYS", [30, 7, 1]);
const UAT_DAYS = days("REMIND_UAT_DAYS", [7, 3, 1]);
const COVER_DAYS = days("REMIND_COVERAGE_DAYS", [90, 60, 30, 7]);
const OPEN_TENDER = "t.status NOT IN ('submitted','under_evaluation','awarded','unsuccessful','no_bid','withdrawn','cancelled','deadline_missed')";

// true the first time a key is seen.
const once = async (key) => (await pool.query("INSERT INTO reminder_log (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key", [key])).rowCount > 0;
const send = (userIds, workspaceId, message) => Promise.all([...new Set(userIds.filter(Boolean))].map((userId) =>
  notify({ userId, type: "reminder", taskId: null, taskTitle: null, workspaceId, message })));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

async function tenderReminders(today) {
  const { rows: tenders } = await pool.query(
    `SELECT t.id, t.workspace_id AS ws, t.code, t.title, t.owner_id AS "ownerId", t.closing_at AS "closingAt",
            to_char(t.bid_security_valid_until, 'YYYY-MM-DD') AS "bidSecurityUntil", t.status,
            array_remove(array_agg(DISTINCT i.owner_id) FILTER (WHERE i.status <> 'done' AND NOT i.not_applicable), NULL) AS "itemOwners"
     FROM tenders t LEFT JOIN tender_items i ON i.tender_id = t.id
     WHERE ${OPEN_TENDER} OR t.bid_security_valid_until IS NOT NULL
     GROUP BY t.id`);
  for (const t of tenders) {
    const open = !["submitted", "under_evaluation", "awarded", "unsuccessful", "no_bid", "withdrawn", "cancelled", "deadline_missed"].includes(t.status);
    if (open && t.closingAt) {
      const closing = localDateStr(new Date(t.closingAt));
      const left = dayDiff(today, closing);
      if (TENDER_DAYS.includes(left) && (await once(`tender:${t.id}:${closing}:${left}`))) {
        await send([t.ownerId, ...t.itemOwners], t.ws, `${t.code} "${t.title}" closes in ${plural(left, "day")} (${closing})`);
      }
      if (new Date(t.closingAt) < new Date() && (await once(`tender-missed:${t.id}:${closing}`))) {
        await send([t.ownerId], t.ws, `${t.code} "${t.title}" passed its deadline (${closing}) without a recorded submission`);
      }
    }
    if (t.bidSecurityUntil) {
      const left = dayDiff(today, t.bidSecurityUntil);
      if (EXPIRY_DAYS.includes(left) && (await once(`bidsec:${t.id}:${t.bidSecurityUntil}:${left}`))) {
        await send([t.ownerId], t.ws, `${t.code}: bid security expires in ${plural(left, "day")} (${t.bidSecurityUntil})`);
      }
    }
  }
  // Overdue checklist items: once per item per due date.
  const { rows: items } = await pool.query(
    `SELECT i.id, i.title, i.owner_id AS "ownerId", to_char(i.due, 'YYYY-MM-DD') AS due, t.workspace_id AS ws, t.code, t.owner_id AS "tenderOwner"
     FROM tender_items i JOIN tenders t ON t.id = i.tender_id
     WHERE ${OPEN_TENDER} AND i.status <> 'done' AND NOT i.not_applicable AND i.due < $1::date`, [today]);
  for (const i of items) {
    if (await once(`titem:${i.id}:${i.due}`)) await send([i.ownerId, i.tenderOwner], i.ws, `${i.code}: "${i.title}" is overdue (due ${i.due})`);
  }
  // Certificates, bid security and other dated documents.
  const { rows: docs } = await pool.query(
    `SELECT d.id, d.title, to_char(d.expires_on, 'YYYY-MM-DD') AS expires, t.workspace_id AS ws, t.code, t.owner_id AS "ownerId"
     FROM tender_documents d JOIN tenders t ON t.id = d.tender_id WHERE d.expires_on IS NOT NULL AND d.expires_on >= $1::date`, [today]);
  for (const d of docs) {
    const left = dayDiff(today, d.expires);
    if (EXPIRY_DAYS.includes(left) && (await once(`tdoc:${d.id}:${d.expires}:${left}`))) await send([d.ownerId], d.ws, `${d.code}: "${d.title}" expires in ${plural(left, "day")} (${d.expires})`);
  }
}

async function lifecycleReminders(today) {
  const { rows: cycles } = await pool.query(
    `SELECT c.id, c.name, c.qa_id AS "qaId", to_char(c.planned_end, 'YYYY-MM-DD') AS "plannedEnd", p.name AS project, p.lead_id AS "leadId", p.workspace_id AS ws
     FROM uat_cycles c JOIN projects p ON p.id = c.project_id
     WHERE c.planned_end IS NOT NULL AND c.status NOT IN ('signed_off','deferred','not_applicable') AND p.completed_at IS NULL`);
  for (const c of cycles) {
    const left = dayDiff(today, c.plannedEnd);
    if (UAT_DAYS.includes(left) && (await once(`uat:${c.id}:${c.plannedEnd}:${left}`))) {
      await send([c.leadId, c.qaId], c.ws, `${c.project}: UAT "${c.name}" is due to finish in ${plural(left, "day")} (${c.plannedEnd})`);
    }
    if (left < 0 && (await once(`uat-overdue:${c.id}:${c.plannedEnd}`))) {
      await send([c.leadId], c.ws, `${c.project}: UAT "${c.name}" is overdue (target ${c.plannedEnd})`); // escalation to the PM
    }
  }
  const coverage = async (sql, label, dateKey) => {
    const { rows } = await pool.query(sql);
    for (const r of rows) {
      const left = dayDiff(today, r.date);
      if (COVER_DAYS.includes(left) && (await once(`${dateKey}:${r.id}:${r.date}:${left}`))) {
        await send([r.leadId, r.ownerId], r.ws, `${r.project}: ${label} in ${plural(left, "day")} (${r.date})`);
      }
    }
  };
  await coverage(`SELECT w.id, to_char(w.confirmed_end, 'YYYY-MM-DD') AS date, w.owner_id AS "ownerId", p.name AS project, p.lead_id AS "leadId", p.workspace_id AS ws
                  FROM warranties w JOIN projects p ON p.id = w.project_id WHERE w.applicable AND w.confirmed_end IS NOT NULL`, "warranty expires", "warranty");
  await coverage(`SELECT a.id, to_char(a.confirmed_end, 'YYYY-MM-DD') AS date, COALESCE(a.renewal_owner_id, a.support_owner_id) AS "ownerId", p.name AS project, p.lead_id AS "leadId", p.workspace_id AS ws
                  FROM amc_terms a JOIN projects p ON p.id = a.project_id WHERE a.applicable AND a.confirmed_end IS NOT NULL`, "AMC expires", "amc-end");
  await coverage(`SELECT a.id, to_char(a.renewal_due, 'YYYY-MM-DD') AS date, a.renewal_owner_id AS "ownerId", p.name AS project, p.lead_id AS "leadId", p.workspace_id AS ws
                  FROM amc_terms a JOIN projects p ON p.id = a.project_id WHERE a.applicable AND a.renewal_due IS NOT NULL`, "AMC renewal is due", "amc-renewal");
}

async function runLifecycleSweep() {
  const today = localDateStr();
  for (const [name, run] of [["tender", tenderReminders], ["lifecycle", lifecycleReminders]]) {
    try { await run(today); } catch (err) { console.error(`${name} reminder sweep failed:`, err.message); }
  }
}

function startLifecycleScheduler() {
  setTimeout(runLifecycleSweep, 15_000);
  setInterval(runLifecycleSweep, 60 * 60 * 1000);
}

module.exports = { startLifecycleScheduler, runLifecycleSweep };
