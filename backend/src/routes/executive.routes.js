const express = require("express");
const { pool } = require("../pool");
const { getPaymentMilestones } = require("../db");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, requireRole } = require("../middleware/workspace");
const { paymentStatus } = require("./payments.routes");
const { localDateStr } = require("../utils/recurrence");

// CEO/CTO portfolio dashboard (BR-08, section 5). Read-only summaries: the
// client filters and aggregates, so every chart follows the same filters.
const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember, requireRole("executive"));

router.get("/summary", async (req, res, next) => {
  try {
    const ws = req.params.workspaceId;
    const today = localDateStr();
    const [projects, receipts, deliveryMilestones, blockers, payments] = await Promise.all([
      // Delivery progress = completed parent tasks / parent tasks (Appendix A.1).
      pool.query(
        `SELECT p.id, p.name, p.identifier, p.client_name AS "clientName", p.project_type AS "projectType",
                CASE WHEN p.completed_at IS NOT NULL THEN 'completed' ELSE p.status END AS status,
                p.health, p.lead_id AS "pmId", u.name AS "pmName",
                to_char(COALESCE(p.start_date, p.created_at::date), 'YYYY-MM-DD') AS "startDate",
                to_char(p.deadline, 'YYYY-MM-DD') AS deadline, p.completed_at AS "completedAt",
                p.contract_value::float8 AS "contractValue", p.currency,
                count(t.id) FILTER (WHERE t.parent_id IS NULL)::int AS "taskTotal",
                count(t.id) FILTER (WHERE t.parent_id IS NULL AND t.status = 'done')::int AS "taskDone",
                count(t.id) FILTER (WHERE t.status <> 'done' AND t.due < $2::date)::int AS "overdueTasks",
                (SELECT count(*)::int FROM project_milestones m WHERE m.project_id = p.id) AS "milestoneTotal",
                (SELECT count(*)::int FROM project_milestones m WHERE m.project_id = p.id AND m.target_date <= $2::date) AS "milestoneReached"
         FROM projects p
         LEFT JOIN users u ON u.id = p.lead_id
         LEFT JOIN tasks t ON t.project_id = p.id
         WHERE p.workspace_id = $1 AND p.name <> 'General'
         GROUP BY p.id, u.name
         ORDER BY lower(p.name)`,
        [ws, today]
      ),
      pool.query(
        `SELECT m.project_id AS "projectId", r.amount::float8 AS amount, to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn"
         FROM payment_receipts r
         JOIN payment_milestones m ON m.id = r.payment_milestone_id
         JOIN projects p ON p.id = m.project_id
         WHERE p.workspace_id = $1`,
        [ws]
      ),
      pool.query(
        `SELECT m.id, m.project_id AS "projectId", m.title, to_char(m.target_date, 'YYYY-MM-DD') AS "targetDate"
         FROM project_milestones m JOIN projects p ON p.id = m.project_id
         WHERE p.workspace_id = $1 AND p.completed_at IS NULL AND m.target_date IS NOT NULL
           AND m.target_date BETWEEN $2::date - 60 AND $2::date + 60
         ORDER BY m.target_date`,
        [ws, today]
      ),
      pool.query(
        `SELECT t.id, t.title, t.project_id AS "projectId", u.name AS "assigneeName", to_char(t.due, 'YYYY-MM-DD') AS due
         FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.assignee_id
         WHERE p.workspace_id = $1 AND t.status = 'blocked'
         ORDER BY t.due NULLS LAST`,
        [ws]
      ),
      getPaymentMilestones(ws),
    ]);

    res.json({
      today,
      projects: projects.rows,
      payments: payments.map((m) => {
        const status = paymentStatus(m);
        return {
          id: m.id, projectId: m.projectId, title: m.title, dueDate: m.dueDate, amount: m.amount,
          received: m.received, invoicedOn: m.invoicedOn, status,
          overdue: status !== "paid" && Boolean(m.dueDate) && m.dueDate < today,
        };
      }),
      receipts: receipts.rows,
      deliveryMilestones: deliveryMilestones.rows,
      blockers: blockers.rows,
    });
  } catch (err) { next(err); }
});

// Tender pipeline (§5, §7.4): counts by stage and outcome, active tender
// progress, upcoming submissions, awards waiting for handover, win rate and
// awarded value. Executives are authorised for amounts.
router.get("/tenders", async (req, res, next) => {
  try {
    const R = require("../tenders/rules");
    const { rows: tenders } = await pool.query(
      `SELECT t.id, t.code, t.title, t.client_agency AS "clientAgency", t.tender_type AS "tenderType", t.status, t.closing_at AS "closingAt",
              t.submitted_at AS "submittedAt", t.project_id AS "projectId", t.handover_to AS "handoverTo", t.currency,
              t.quoted_amount::float8 AS "quotedAmount", t.estimated_value::float8 AS "estimatedValue", o.name AS "ownerName"
       FROM tenders t LEFT JOIN users o ON o.id = t.owner_id WHERE t.workspace_id = $1`, [req.params.workspaceId]);
    const items = tenders.length ? (await pool.query(
      `SELECT id, tender_id AS "tenderId", parent_id AS "parentId", mandatory, not_applicable AS "notApplicable", status, due::text AS due
       FROM tender_items WHERE tender_id = ANY($1::uuid[])`, [tenders.map((t) => t.id)])).rows : [];
    const byStatus = Object.fromEntries(R.STATUSES.map((st) => [st, 0]));
    tenders.forEach((t) => { byStatus[t.status] += 1; });
    const now = new Date();
    const active = tenders.filter((t) => !R.CLOSED.has(t.status) && !["submitted", "under_evaluation"].includes(t.status)).map((t) => {
      const mine = items.filter((i) => i.tenderId === t.id);
      return { ...t, progress: R.preparationProgress(mine), daysRemaining: R.daysUntil(t.closingAt, now),
        blocked: mine.filter((i) => i.status === "blocked").length, overdue: mine.filter((i) => i.status !== "done" && !i.notApplicable && i.due && i.due < localDateStr()).length };
    }).sort((a, b) => (a.closingAt || "9").toString().localeCompare((b.closingAt || "9").toString()));
    const awarded = tenders.filter((t) => t.status === "awarded");
    res.json({
      byStatus, total: tenders.length, active,
      upcoming: active.filter((t) => t.daysRemaining !== null && t.daysRemaining >= 0 && t.daysRemaining <= 30),
      submitted: tenders.filter((t) => t.submittedAt).length,
      awaitingHandover: awarded.filter((t) => !t.projectId),
      winRate: R.winRate(tenders),
      awardedValue: awarded.reduce((sum, t) => sum + (t.quotedAmount || 0), 0),
    });
  } catch (err) { next(err); }
});

// Delivery lifecycle (§5, §8): UAT and sign-off, warranty and AMC per
// project, as counts, dates and exceptions. No editing from here.
router.get("/lifecycle", async (req, res, next) => {
  try {
    const { projectLifecycle, lifecycleRow } = require("../lifecycle/routes");
    const { getProjectsForWorkspace } = require("../db");
    const today = localDateStr();
    const projects = (await getProjectsForWorkspace(req.params.workspaceId)).filter((p) => p.name !== "General");
    const data = await projectLifecycle(projects.map((p) => p.id), today);
    const rows = projects.map((p) => lifecycleRow(p, data.get(p.id), today));
    const count = (pick, values) => Object.fromEntries(values.map((v) => [v, rows.filter((r) => pick(r) === v).length]));
    res.json({
      today, rows: rows.filter((r) => r.uat.cycles || r.warranty || r.amc),
      uat: { signedOff: rows.filter((r) => r.uat.status === "signed_off").length, awaitingSignoff: rows.filter((r) => r.uat.awaitingSignoff).length, overdue: rows.filter((r) => r.uat.overdue).length,
        inProgress: rows.filter((r) => r.uat.cycles && !["signed_off", "not_applicable", "not_scheduled"].includes(r.uat.status)).length },
      warranty: count((r) => r.warranty?.status, ["pending_commencement", "upcoming", "active", "expiring_soon", "expired"]),
      amc: { ...count((r) => r.amc?.status, ["not_initiated", "proposal_pending", "awaiting_approval", "upcoming", "active", "expiring_soon", "expired", "renewed", "not_renewed"]),
        renewalDue: rows.filter((r) => r.attention.includes("Renewal due")).length },
      exceptions: rows.filter((r) => r.attention.length).map((r) => ({ projectId: r.projectId, projectName: r.projectName, attention: r.attention })),
    });
  } catch (err) { next(err); }
});

module.exports = router;
