const express = require("express");
const { pool } = require("../pool");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, denyRole } = require("../middleware/workspace");
const { canPlanProject } = require("../utils/roles");
const { notify } = require("../utils/notify");
const { getProjectById, getProjectsForWorkspace, getWorkspaceMembers } = require("../db");
const { localDateStr } = require("../utils/recurrence");
const L = require("./rules");

// BA/PM lifecycle register (BRD v2.2 §8): UAT cycles and findings, warranty
// and AMC terms per project. The project's PM/BA (and admins) maintain it;
// CEO/CTO get read-only summaries on their dashboard. No amounts here.
const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember, denyRole("executive"));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => DATE_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/* ---------------- field specs ---------------- */
// { key: [column, type, options] }. Types: text, date, int, bool, enum, user.
const S = {
  uat: {
    name: ["name", "text", { required: true, max: 200 }], mandatory: ["mandatory", "bool"],
    status: ["status", "enum", { values: L.UAT_STATUSES }], statusReason: ["status_reason", "text"],
    plannedStart: ["planned_start", "date", { audited: true }], plannedEnd: ["planned_end", "date", { audited: true }],
    actualStart: ["actual_start", "date"], actualEnd: ["actual_end", "date"],
    clientContact: ["client_contact", "text", { max: 300 }], qaId: ["qa_id", "user"],
    environment: ["environment", "text", { max: 300 }], scope: ["scope", "text"],
    casesPlanned: ["cases_planned", "int"], casesExecuted: ["cases_executed", "int"], casesPassed: ["cases_passed", "int"],
    casesFailed: ["cases_failed", "int"], casesBlocked: ["cases_blocked", "int"],
    signoffDate: ["signoff_date", "date"], signoffBy: ["signoff_by", "text", { max: 300 }], signoffEvidence: ["signoff_evidence", "text", { max: 2000 }],
    acceptedExceptions: ["accepted_exceptions", "text"], remarks: ["remarks", "text"],
  },
  finding: {
    title: ["title", "text", { required: true, max: 300 }], severity: ["severity", "enum", { values: L.FINDING_SEVERITIES }],
    ownerId: ["owner_id", "user"], targetFix: ["target_fix", "date"], retestStatus: ["retest_status", "enum", { values: L.RETEST }],
    evidence: ["evidence", "text", { max: 2000 }],
  },
  warranty: {
    label: ["label", "text", { max: 200 }], applicable: ["applicable", "bool"], naReason: ["na_reason", "text"],
    durationMonths: ["duration_months", "int", { nullable: true, min: 1 }], triggerEvent: ["trigger_event", "enum", { values: L.TRIGGERS }],
    triggerDate: ["trigger_date", "date"], plannedStart: ["planned_start", "date"], plannedEnd: ["planned_end", "date"],
    confirmedStart: ["confirmed_start", "date", { audited: true }], confirmedEnd: ["confirmed_end", "date", { audited: true }],
    ownerId: ["owner_id", "user"], contractClause: ["contract_clause", "text"], evidence: ["evidence", "text", { max: 2000 }], remarks: ["remarks", "text"],
  },
  amc: {
    contractRef: ["contract_ref", "text", { max: 200 }], applicable: ["applicable", "bool"], naReason: ["na_reason", "text"],
    scope: ["scope", "text"], sla: ["sla", "text"], durationMonths: ["duration_months", "int", { nullable: true, min: 1 }],
    approvalStatus: ["approval_status", "enum", { values: L.AMC_APPROVAL }],
    plannedStart: ["planned_start", "date"], plannedEnd: ["planned_end", "date"],
    confirmedStart: ["confirmed_start", "date", { audited: true }], confirmedEnd: ["confirmed_end", "date", { audited: true }],
    renewalDue: ["renewal_due", "date", { audited: true }], renewalOwnerId: ["renewal_owner_id", "user"], supportOwnerId: ["support_owner_id", "user"],
    agreementEvidence: ["agreement_evidence", "text", { max: 2000 }], nextAction: ["next_action", "text", { max: 500 }], remarks: ["remarks", "text"],
  },
};
const TABLE = { uat: "uat_cycles", finding: "uat_findings", warranty: "warranties", amc: "amc_terms" };

const SELECT = {
  uat: `c.id, c.project_id AS "projectId", c.name, c.mandatory, c.status, c.status_reason AS "statusReason",
    to_char(c.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(c.planned_end, 'YYYY-MM-DD') AS "plannedEnd",
    to_char(c.actual_start, 'YYYY-MM-DD') AS "actualStart", to_char(c.actual_end, 'YYYY-MM-DD') AS "actualEnd",
    c.client_contact AS "clientContact", c.qa_id AS "qaId", c.environment, c.scope,
    c.cases_planned AS "casesPlanned", c.cases_executed AS "casesExecuted", c.cases_passed AS "casesPassed",
    c.cases_failed AS "casesFailed", c.cases_blocked AS "casesBlocked", to_char(c.signoff_date, 'YYYY-MM-DD') AS "signoffDate",
    c.signoff_by AS "signoffBy", c.signoff_evidence AS "signoffEvidence", c.accepted_exceptions AS "acceptedExceptions",
    c.remarks, c.updated_at AS "updatedAt"`,
  finding: `f.id, f.cycle_id AS "cycleId", f.title, f.severity, f.owner_id AS "ownerId", to_char(f.target_fix, 'YYYY-MM-DD') AS "targetFix",
    f.retest_status AS "retestStatus", f.evidence, f.created_at AS "createdAt"`,
  warranty: `w.id, w.project_id AS "projectId", w.label, w.applicable, w.na_reason AS "naReason", w.duration_months AS "durationMonths",
    w.trigger_event AS "triggerEvent", to_char(w.trigger_date, 'YYYY-MM-DD') AS "triggerDate",
    to_char(w.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(w.planned_end, 'YYYY-MM-DD') AS "plannedEnd",
    to_char(w.confirmed_start, 'YYYY-MM-DD') AS "confirmedStart", to_char(w.confirmed_end, 'YYYY-MM-DD') AS "confirmedEnd",
    w.owner_id AS "ownerId", w.contract_clause AS "contractClause", w.evidence, w.remarks, w.updated_at AS "updatedAt"`,
  amc: `a.id, a.project_id AS "projectId", a.previous_term_id AS "previousTermId", a.contract_ref AS "contractRef", a.applicable,
    a.na_reason AS "naReason", a.scope, a.sla, a.duration_months AS "durationMonths", a.approval_status AS "approvalStatus",
    to_char(a.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(a.planned_end, 'YYYY-MM-DD') AS "plannedEnd",
    to_char(a.confirmed_start, 'YYYY-MM-DD') AS "confirmedStart", to_char(a.confirmed_end, 'YYYY-MM-DD') AS "confirmedEnd",
    to_char(a.renewal_due, 'YYYY-MM-DD') AS "renewalDue", a.renewal_owner_id AS "renewalOwnerId", a.support_owner_id AS "supportOwnerId",
    a.agreement_evidence AS "agreementEvidence", a.next_action AS "nextAction", a.remarks, a.updated_at AS "updatedAt"`,
};
const ALIAS = { uat: "c", finding: "f", warranty: "w", amc: "a" };
const fetchOne = async (kind, id) => (UUID_RE.test(id || "")
  ? (await pool.query(`SELECT ${SELECT[kind]} FROM ${TABLE[kind]} ${ALIAS[kind]} WHERE ${ALIAS[kind]}.id = $1`, [id])).rows[0] || null : null);

// Body -> { cols, values, changes } using a spec. members: Map of eligible users.
function readBody(spec, body, members, { creating = false } = {}) {
  const cols = {};
  const values = {};
  for (const [key, [col, type, opt = {}]] of Object.entries(spec)) {
    let v = body[key];
    if (v === undefined) {
      if (creating && opt.required) return { error: `${key} is required` };
      continue;
    }
    if (type === "text") {
      v = typeof v === "string" ? v.trim().slice(0, opt.max || 4000) : "";
      if (opt.required && !v) return { error: `${key} can't be empty` };
    } else if (type === "date") {
      if (v === "" || v === null) v = null;
      else if (typeof v !== "string" || !isDate(v)) return { error: `${key} must be a date (YYYY-MM-DD)` };
    } else if (type === "int") {
      if ((v === "" || v === null) && opt.nullable) v = null;
      else { v = Number(v); if (!Number.isInteger(v) || v < (opt.min ?? 0) || v > 1_000_000) return { error: `${key} must be a whole number${opt.min ? ` of at least ${opt.min}` : ""}` }; }
    } else if (type === "bool") v = v === true;
    else if (type === "enum") { if (!opt.values.includes(v)) return { error: `${key} isn't one of: ${opt.values.join(", ")}` }; }
    else if (type === "user") {
      if (v === "" || v === null) v = null;
      else if (!members.has(v)) return { error: `${key} must be a member of this workspace (not CEO/CTO)` };
    }
    cols[col] = v;
    values[key] = v;
  }
  return { cols, values };
}

async function insertRow(kind, base, cols) {
  const all = { ...base, ...cols };
  const names = Object.keys(all);
  const { rows } = await pool.query(`INSERT INTO ${TABLE[kind]} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, Object.values(all));
  return fetchOne(kind, rows[0].id);
}
async function updateRow(kind, id, cols) {
  const names = Object.keys(cols);
  if (names.length) {
    const touch = kind === "finding" ? "" : ", updated_at = now()";
    await pool.query(`UPDATE ${TABLE[kind]} SET ${names.map((n, i) => `${n} = $${i + 2}`).join(", ")}${touch} WHERE id = $1`, [id, ...Object.values(cols)]);
  }
  return fetchOne(kind, id);
}
const logEvent = (projectId, entity, entityId, actorId, message, reason = "", detail = {}) =>
  pool.query("INSERT INTO lifecycle_events (project_id, entity, entity_id, message, reason, detail, actor_id) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [projectId, entity, entityId, message, reason, detail, actorId]);

const eligibleMembers = async (ws) => new Map((await getWorkspaceMembers(ws)).filter((m) => m.role !== "executive").map((m) => [m.id, m]));

// The project, if this member maintains its lifecycle.
async function projectFor(req, res, projectId) {
  const project = UUID_RE.test(projectId || "") ? await getProjectById(projectId) : null;
  if (!project || project.workspaceId !== req.params.workspaceId) { res.status(404).json({ error: "Project not found" }); return null; }
  if (!canPlanProject(req.membership, project, req.user.id)) { res.status(403).json({ error: "Only this project's PM or BA can maintain its lifecycle records" }); return null; }
  return project;
}
// Same, starting from a record id.
async function recordFor(req, res, kind, id) {
  const rec = await fetchOne(kind, id);
  if (!rec) { res.status(404).json({ error: "Record not found" }); return {}; }
  let projectId = rec.projectId;
  if (kind === "finding") projectId = (await fetchOne("uat", rec.cycleId))?.projectId;
  const project = await projectFor(req, res, projectId);
  return project ? { rec, project } : {};
}

// Changing dates that were already set, or marking something not applicable,
// needs a reason (§8.4). Returns an error message or the list of changes.
function auditedChanges(spec, before, values) {
  const changes = [];
  for (const [key, [, , opt = {}]] of Object.entries(spec)) {
    if (!opt.audited || values[key] === undefined) continue;
    if (before && before[key] && values[key] !== before[key]) changes.push(`${key}: ${before[key]} → ${values[key] || "cleared"}`);
  }
  return changes;
}

/* ---------------- dashboard (§8.4) ---------------- */

async function projectLifecycle(projectIds, today) {
  if (!projectIds.length) return new Map();
  const [cycles, findings, warranties, amcs] = await Promise.all([
    pool.query(`SELECT ${SELECT.uat} FROM uat_cycles c WHERE c.project_id = ANY($1::uuid[]) ORDER BY c.planned_start NULLS LAST, c.created_at`, [projectIds]),
    pool.query(`SELECT ${SELECT.finding}, c.project_id AS "projectId" FROM uat_findings f JOIN uat_cycles c ON c.id = f.cycle_id WHERE c.project_id = ANY($1::uuid[]) ORDER BY f.created_at`, [projectIds]),
    pool.query(`SELECT ${SELECT.warranty} FROM warranties w WHERE w.project_id = ANY($1::uuid[]) ORDER BY w.created_at`, [projectIds]),
    pool.query(`SELECT ${SELECT.amc} FROM amc_terms a WHERE a.project_id = ANY($1::uuid[]) ORDER BY a.confirmed_start NULLS LAST, a.created_at`, [projectIds]),
  ]);
  const out = new Map(projectIds.map((id) => [id, { cycles: [], findings: [], warranties: [], amc: [] }]));
  cycles.rows.forEach((c) => out.get(c.projectId).cycles.push({ ...c, progress: L.uatProgress(c), overdue: L.uatOverdue(c, today) }));
  findings.rows.forEach((f) => out.get(f.projectId).findings.push(f));
  warranties.rows.forEach((w) => out.get(w.projectId).warranties.push({ ...w, ...L.warrantyStatus(w, today) }));
  const renewed = new Set(amcs.rows.filter((a) => a.previousTermId).map((a) => a.previousTermId));
  amcs.rows.forEach((a) => out.get(a.projectId).amc.push({ ...a, ...L.amcStatus(a, today, { renewedBy: renewed.has(a.id) }) }));
  return out;
}

const WARRANTY_RANK = ["expiring_soon", "active", "upcoming", "pending_commencement", "expired", "not_applicable"];
const AMC_RANK = ["expiring_soon", "active", "upcoming", "awaiting_approval", "proposal_pending", "not_initiated", "expired", "not_renewed", "renewed", "not_applicable"];
const pickHeadline = (records, rank) => [...records].sort((a, b) => rank.indexOf(a.status) - rank.indexOf(b.status))[0] || null;

// One row per project: the headline of each dimension.
function lifecycleRow(project, data, today) {
  const uat = L.uatSummary(data.cycles, today);
  const openFindings = data.findings.filter((f) => L.FINDING_OPEN.has(f.retestStatus)).length;
  // The headline is current cover first, then what comes next, then history:
  // a proposed renewal must not hide a term that is about to run out.
  const warranty = pickHeadline(data.warranties, WARRANTY_RANK);
  const amc = pickHeadline(data.amc, AMC_RANK);
  const renewalDue = data.amc.map((a) => a.renewalDue).filter(Boolean).filter((d) => d >= today).sort()[0] || null;
  const flags = L.coverageFlags(data.warranties, data.amc);
  const attention = [];
  if (uat.overdue) attention.push("UAT overdue");
  if (uat.awaitingSignoff) attention.push("Sign-off pending");
  if (warranty?.status === "expiring_soon") attention.push("Warranty expiring");
  if (warranty?.status === "pending_commencement") attention.push("Warranty not started");
  if (amc && ["not_initiated", "proposal_pending", "awaiting_approval"].includes(amc.status) && warranty && ["expiring_soon", "expired"].includes(warranty.status)) attention.push("AMC commencement pending");
  if (amc?.status === "expiring_soon") attention.push("AMC expiring");
  if (renewalDue && L.dayDiff(today, renewalDue) <= L.EXPIRING_SOON_DAYS) attention.push("Renewal due");
  flags.forEach((f) => attention.push(f.kind === "gap" ? "Coverage gap" : "Coverage overlap"));
  return {
    projectId: project.id, projectName: project.name, clientName: project.clientName || "",
    projectStatus: project.completedAt ? "completed" : project.status || "active", leadId: project.leadId || null,
    uat, openFindings,
    warranty: warranty && { status: warranty.status, start: warranty.confirmedStart, end: warranty.confirmedEnd, daysRemaining: warranty.daysRemaining, ownerId: warranty.ownerId },
    amc: amc && { status: amc.status, start: amc.confirmedStart, end: amc.confirmedEnd, daysRemaining: amc.daysRemaining, renewalDue: amc.renewalDue, nextAction: amc.nextAction, ownerId: amc.renewalOwnerId || amc.supportOwnerId },
    renewalDue, flags, attention,
  };
}

const myProjects = async (req) => (await getProjectsForWorkspace(req.params.workspaceId))
  .filter((p) => p.name !== "General" && canPlanProject(req.membership, p, req.user.id));

router.get("/", async (req, res, next) => {
  try {
    const today = localDateStr();
    const projects = await myProjects(req);
    const data = await projectLifecycle(projects.map((p) => p.id), today);
    res.json({ rows: projects.map((p) => lifecycleRow(p, data.get(p.id), today)), today, expiringSoonDays: L.EXPIRING_SOON_DAYS });
  } catch (err) { next(err); }
});

router.get("/projects/:projectId", async (req, res, next) => {
  try {
    const project = await projectFor(req, res, req.params.projectId);
    if (!project) return;
    const today = localDateStr();
    const data = (await projectLifecycle([project.id], today)).get(project.id);
    const events = (await pool.query(
      `SELECT e.id, e.entity, e.entity_id AS "entityId", e.message, e.reason, u.name AS "actorName", e.created_at AS "createdAt"
       FROM lifecycle_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.project_id = $1 ORDER BY e.created_at DESC LIMIT 100`, [project.id])).rows;
    res.json({
      project: { id: project.id, name: project.name, clientName: project.clientName || "" },
      ...data, summary: lifecycleRow(project, data, today), events,
      suggestedAmcStart: L.suggestedAmcStart(data.warranties), today,
    });
  } catch (err) { next(err); }
});

/* ---------------- UAT ---------------- */

const uatMerged = (before, values) => ({
  casesPlanned: 0, casesExecuted: 0, casesPassed: 0, casesFailed: 0, casesBlocked: 0, status: "not_scheduled", ...before, ...values,
});
const orderError = (m, a, b, label) => (m[a] && m[b] && m[b] < m[a] ? `${label} end can't be before its start` : null);

async function tellUat(req, project, cycle, message) {
  const to = new Set([project.leadId, cycle.qaId].filter((id) => id && id !== req.user.id));
  for (const userId of to) await notify({ userId, type: "lifecycle", taskId: null, taskTitle: null, workspaceId: req.params.workspaceId, message: `${project.name}: ${message}` });
}

router.post("/projects/:projectId/uat", async (req, res, next) => {
  try {
    const project = await projectFor(req, res, req.params.projectId);
    if (!project) return;
    const { cols, values, error } = readBody(S.uat, req.body || {}, await eligibleMembers(req.params.workspaceId), { creating: true });
    if (error) return res.status(400).json({ error });
    const merged = uatMerged({ mandatory: true }, values);
    const err = L.uatError(merged) || orderError(merged, "plannedStart", "plannedEnd", "Planned") || orderError(merged, "actualStart", "actualEnd", "Actual");
    if (err) return res.status(400).json({ error: err });
    const cycle = await insertRow("uat", { project_id: project.id, created_by: req.user.id }, cols);
    await logEvent(project.id, "uat", cycle.id, req.user.id, `UAT cycle "${cycle.name}" added`);
    if (cycle.plannedEnd) await tellUat(req, project, cycle, `UAT "${cycle.name}" scheduled${cycle.plannedStart ? ` ${cycle.plannedStart} to` : " to end"} ${cycle.plannedEnd}`);
    res.status(201).json({ cycle });
  } catch (err) { next(err); }
});

router.patch("/uat/:id", async (req, res, next) => {
  try {
    const { rec, project } = await recordFor(req, res, "uat", req.params.id);
    if (!rec) return;
    const body = req.body || {};
    const { cols, values, error } = readBody(S.uat, body, await eligibleMembers(req.params.workspaceId));
    if (error) return res.status(400).json({ error });
    const merged = uatMerged(rec, values);
    const err = L.uatError(merged) || orderError(merged, "plannedStart", "plannedEnd", "Planned") || orderError(merged, "actualStart", "actualEnd", "Actual");
    if (err) return res.status(400).json({ error: err });
    const changes = auditedChanges(S.uat, rec, values);
    const reason = typeof body.changeReason === "string" ? body.changeReason.trim() : "";
    if (changes.length && !reason) return res.status(400).json({ error: "Give the reason the planned dates changed" });
    const saved = await updateRow("uat", rec.id, cols);
    if (changes.length) await logEvent(project.id, "uat", rec.id, req.user.id, `"${rec.name}" dates revised: ${changes.join(", ")}`, reason);
    if (values.status && values.status !== rec.status) {
      await logEvent(project.id, "uat", rec.id, req.user.id, `"${rec.name}": ${rec.status} → ${values.status}`, merged.statusReason || "");
      await tellUat(req, project, saved, `UAT "${rec.name}" is now ${values.status.replace(/_/g, " ")}`);
    } else if (changes.length) {
      await tellUat(req, project, saved, `UAT "${rec.name}" rescheduled: ${changes.join(", ")}`);
    }
    res.json({ cycle: { ...saved, progress: L.uatProgress(saved) } });
  } catch (err) { next(err); }
});

router.delete("/uat/:id", async (req, res, next) => {
  try {
    const { rec, project } = await recordFor(req, res, "uat", req.params.id);
    if (!rec) return;
    if (rec.status === "signed_off" && req.membership.role !== "admin") return res.status(409).json({ error: "A signed-off cycle is evidence; only an admin can remove it" });
    await pool.query("DELETE FROM uat_cycles WHERE id = $1", [rec.id]);
    await logEvent(project.id, "uat", rec.id, req.user.id, `UAT cycle "${rec.name}" removed`);
    res.status(204).end();
  } catch (err) { next(err); }
});

router.post("/uat/:id/findings", async (req, res, next) => {
  try {
    const { rec: cycle, project } = await recordFor(req, res, "uat", req.params.id);
    if (!cycle) return;
    const { cols, error } = readBody(S.finding, req.body || {}, await eligibleMembers(req.params.workspaceId), { creating: true });
    if (error) return res.status(400).json({ error });
    const finding = await insertRow("finding", { cycle_id: cycle.id }, cols);
    await logEvent(project.id, "finding", finding.id, req.user.id, `Finding "${finding.title}" (${finding.severity}) logged on "${cycle.name}"`);
    if (finding.ownerId && finding.ownerId !== req.user.id) {
      await notify({ userId: finding.ownerId, type: "lifecycle", taskId: null, taskTitle: null, workspaceId: req.params.workspaceId, message: `${project.name}: UAT finding "${finding.title}" (${finding.severity}) assigned to you${finding.targetFix ? `, fix by ${finding.targetFix}` : ""}` });
    }
    res.status(201).json({ finding });
  } catch (err) { next(err); }
});

router.patch("/findings/:id", async (req, res, next) => {
  try {
    const { rec, project } = await recordFor(req, res, "finding", req.params.id);
    if (!rec) return;
    const { cols, values, error } = readBody(S.finding, req.body || {}, await eligibleMembers(req.params.workspaceId));
    if (error) return res.status(400).json({ error });
    const saved = await updateRow("finding", rec.id, cols);
    if (values.retestStatus && values.retestStatus !== rec.retestStatus) await logEvent(project.id, "finding", rec.id, req.user.id, `Finding "${rec.title}": ${rec.retestStatus} → ${values.retestStatus}`);
    if (values.ownerId && values.ownerId !== rec.ownerId && values.ownerId !== req.user.id) {
      await notify({ userId: values.ownerId, type: "lifecycle", taskId: null, taskTitle: null, workspaceId: req.params.workspaceId, message: `${project.name}: UAT finding "${saved.title}" assigned to you` });
    }
    res.json({ finding: saved });
  } catch (err) { next(err); }
});

router.delete("/findings/:id", async (req, res, next) => {
  try {
    const { rec, project } = await recordFor(req, res, "finding", req.params.id);
    if (!rec) return;
    await pool.query("DELETE FROM uat_findings WHERE id = $1", [rec.id]);
    await logEvent(project.id, "finding", rec.id, req.user.id, `Finding "${rec.title}" removed`);
    res.status(204).end();
  } catch (err) { next(err); }
});

/* ---------------- warranty and AMC ---------------- */

function coverageError(m) {
  if (m.applicable === false && !String(m.naReason || "").trim()) return "Give the reason this doesn't apply";
  return orderError(m, "plannedStart", "plannedEnd", "Planned") || orderError(m, "confirmedStart", "confirmedEnd", "Confirmed");
}

for (const kind of ["warranty", "amc"]) {
  const noun = kind === "amc" ? "AMC term" : "Warranty";
  router.post(`/projects/:projectId/${kind === "amc" ? "amc" : "warranties"}`, async (req, res, next) => {
    try {
      const project = await projectFor(req, res, req.params.projectId);
      if (!project) return;
      const { cols, values, error } = readBody(S[kind], req.body || {}, await eligibleMembers(req.params.workspaceId), { creating: true });
      if (error) return res.status(400).json({ error });
      const err = coverageError({ applicable: true, ...values });
      if (err) return res.status(400).json({ error: err });
      const rec = await insertRow(kind, { project_id: project.id, created_by: req.user.id }, cols);
      await logEvent(project.id, kind, rec.id, req.user.id, `${noun} added${rec.applicable === false ? " as not applicable" : ""}`, rec.naReason || "");
      res.status(201).json({ record: rec });
    } catch (err) { next(err); }
  });

  router.patch(`/${kind === "amc" ? "amc" : "warranties"}/:id`, async (req, res, next) => {
    try {
      const { rec, project } = await recordFor(req, res, kind, req.params.id);
      if (!rec) return;
      const body = req.body || {};
      const { cols, values, error } = readBody(S[kind], body, await eligibleMembers(req.params.workspaceId));
      if (error) return res.status(400).json({ error });
      const merged = { ...rec, ...values };
      const err = coverageError(merged);
      if (err) return res.status(400).json({ error: err });
      // Corrections and extensions of confirmed dates need a reason (§8.4);
      // the original dates stay in the history.
      const changes = auditedChanges(S[kind], rec, values);
      const reason = typeof body.changeReason === "string" ? body.changeReason.trim() : "";
      if (changes.length && !reason) return res.status(400).json({ error: "Give the reason for changing confirmed dates (correction or extension)" });
      const saved = await updateRow(kind, rec.id, cols);
      if (changes.length) await logEvent(project.id, kind, rec.id, req.user.id, `${noun} dates changed: ${changes.join(", ")}`, reason, { before: rec });
      if (values.applicable !== undefined && values.applicable !== rec.applicable) await logEvent(project.id, kind, rec.id, req.user.id, `${noun} marked ${values.applicable ? "applicable" : "not applicable"}`, merged.naReason || "");
      if (values.approvalStatus && values.approvalStatus !== rec.approvalStatus) await logEvent(project.id, kind, rec.id, req.user.id, `AMC approval: ${rec.approvalStatus} → ${values.approvalStatus}`);
      res.json({ record: saved });
    } catch (err) { next(err); }
  });

  router.delete(`/${kind === "amc" ? "amc" : "warranties"}/:id`, async (req, res, next) => {
    try {
      const { rec, project } = await recordFor(req, res, kind, req.params.id);
      if (!rec) return;
      if (req.membership.role !== "admin" && rec.confirmedStart) return res.status(409).json({ error: `A ${noun.toLowerCase()} with confirmed dates is contract evidence; only an admin can remove it` });
      await pool.query(`DELETE FROM ${TABLE[kind]} WHERE id = $1`, [rec.id]);
      await logEvent(project.id, kind, rec.id, req.user.id, `${noun} removed`);
      res.status(204).end();
    } catch (err) { next(err); }
  });
}

// Start the next AMC term from this one (renewal history, §8.3). The new term
// is proposed, not active: it needs its own approval and confirmed dates.
router.post("/amc/:id/renew", async (req, res, next) => {
  try {
    const { rec, project } = await recordFor(req, res, "amc", req.params.id);
    if (!rec) return;
    const existing = (await pool.query("SELECT id FROM amc_terms WHERE previous_term_id = $1", [rec.id])).rows[0];
    if (existing) return res.status(409).json({ error: "This term already has a renewal" });
    let plannedStart = null, plannedEnd = null;
    if (rec.confirmedEnd) {
      const d = new Date(`${rec.confirmedEnd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); plannedStart = d.toISOString().slice(0, 10);
      if (rec.durationMonths) { const e = new Date(d); e.setUTCMonth(e.getUTCMonth() + rec.durationMonths); e.setUTCDate(e.getUTCDate() - 1); plannedEnd = e.toISOString().slice(0, 10); }
    }
    const term = await insertRow("amc", { project_id: project.id, created_by: req.user.id, previous_term_id: rec.id }, {
      contract_ref: rec.contractRef, scope: rec.scope, sla: rec.sla, duration_months: rec.durationMonths, approval_status: "proposal_pending",
      planned_start: plannedStart, planned_end: plannedEnd, renewal_owner_id: rec.renewalOwnerId, support_owner_id: rec.supportOwnerId,
    });
    await logEvent(project.id, "amc", term.id, req.user.id, "AMC renewal proposed", "", { previousTermId: rec.id });
    res.status(201).json({ record: term });
  } catch (err) { next(err); }
});

/* ---------------- registers (§8.5) ---------------- */

router.get("/export.csv", async (req, res, next) => {
  try {
    const today = localDateStr();
    const projects = await myProjects(req);
    const data = await projectLifecycle(projects.map((p) => p.id), today);
    const register = ["uat", "warranty", "amc", "overdue"].includes(req.query.register) ? req.query.register : "uat";
    let header, rows = [];
    if (register === "uat") {
      header = ["Project", "Cycle", "Mandatory", "Status", "Planned start", "Planned end", "Actual start", "Actual end", "Planned cases", "Executed", "Passed", "Failed", "Blocked", "Progress %", "Sign-off date", "Signatory", "Sign-off evidence"];
      for (const p of projects) for (const c of data.get(p.id).cycles) rows.push([p.name, c.name, c.mandatory ? "Yes" : "No", c.status, c.plannedStart, c.plannedEnd, c.actualStart, c.actualEnd, c.casesPlanned, c.casesExecuted, c.casesPassed, c.casesFailed, c.casesBlocked, c.progress ?? "N/A", c.signoffDate, c.signoffBy, c.signoffEvidence]);
    } else if (register === "warranty") {
      header = ["Project", "Warranty", "Status", "Trigger", "Trigger date", "Confirmed start", "Confirmed end", "Days remaining", "Evidence"];
      for (const p of projects) for (const w of data.get(p.id).warranties) rows.push([p.name, w.label, w.status, w.triggerEvent, w.triggerDate, w.confirmedStart, w.confirmedEnd, w.daysRemaining ?? "", w.evidence]);
    } else if (register === "amc") {
      header = ["Project", "Contract ref", "Status", "Approval", "Confirmed start", "Confirmed end", "Renewal due", "Days remaining", "Next action", "Agreement evidence"];
      for (const p of projects) for (const a of data.get(p.id).amc) rows.push([p.name, a.contractRef, a.status, a.approvalStatus, a.confirmedStart, a.confirmedEnd, a.renewalDue, a.daysRemaining ?? "", a.nextAction, a.agreementEvidence]);
    } else {
      header = ["Project", "Item", "Due / ends", "Days", "Attention"];
      for (const p of projects) {
        const row = lifecycleRow(p, data.get(p.id), today);
        for (const c of data.get(p.id).cycles.filter((x) => x.overdue)) rows.push([p.name, `UAT: ${c.name}`, c.plannedEnd, L.dayDiff(today, c.plannedEnd), "UAT overdue"]);
        if (row.attention.length) rows.push([p.name, "Project", row.renewalDue || row.warranty?.end || "", "", row.attention.join("; ")]);
      }
    }
    const cell = (v) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s; };
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="${register}-register-${today}.csv"`);
    res.send("\ufeff" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n"));
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.projectLifecycle = projectLifecycle;
module.exports.lifecycleRow = lifecycleRow;
