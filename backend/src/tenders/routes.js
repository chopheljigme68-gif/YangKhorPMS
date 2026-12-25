const express = require("express");
const fs = require("fs");
const path = require("path");
const { pool } = require("../pool");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, denyRole } = require("../middleware/workspace");
const { canManageTenders, seesTenderFinance } = require("../utils/roles");
const { notify, broadcastProjectsChanged } = require("../utils/notify");
const { createProject, setProjectLead, getWorkspaceMembers } = require("../db");
const { makeUploader, DOCUMENT_EXTENSIONS, UPLOAD_ROOT } = require("../utils/upload");
const R = require("./rules");

// Tenders (BRD v2.2 §7). Procurement and admins manage them; anyone given a
// checklist item works on it here; the PM a won tender is handed to turns it
// into a project. CEO/CTO see summaries on their dashboard only.
const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember, denyRole("executive"));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => typeof s === "string" && DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const isInstant = (s) => typeof s === "string" && !Number.isNaN(Date.parse(s));
const text = (v, max = 4000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const money = (v) => (v === null || v === "" || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : NaN);

const TENDER_SELECT = `
  t.id, t.code, t.title, t.reference_no AS "referenceNo", t.client_agency AS "clientAgency", t.tender_type AS "tenderType",
  t.source_url AS "sourceUrl", to_char(t.published_on, 'YYYY-MM-DD') AS "publishedOn",
  t.closing_at AS "closingAt", t.original_closing_at AS "originalClosingAt", t.owner_id AS "ownerId", t.status,
  t.eligibility_criteria AS "eligibilityCriteria", t.eligibility_findings AS "eligibilityFindings",
  t.bid_decision AS "bidDecision", t.decision_approver AS "decisionApprover", to_char(t.decision_on, 'YYYY-MM-DD') AS "decisionOn",
  t.decision_reason AS "decisionReason", t.review_by AS "reviewBy", t.review_ref AS "reviewRef",
  t.currency, t.estimated_value::float8 AS "estimatedValue", t.quoted_amount::float8 AS "quotedAmount",
  t.bid_security_required AS "bidSecurityRequired", t.bid_security_amount::float8 AS "bidSecurityAmount",
  to_char(t.bid_security_valid_until, 'YYYY-MM-DD') AS "bidSecurityValidUntil", t.bid_security_status AS "bidSecurityStatus",
  t.submitted_at AS "submittedAt", t.submission_method AS "submissionMethod", t.submission_evidence AS "submissionEvidence",
  t.acknowledgement, to_char(t.result_on, 'YYYY-MM-DD') AS "resultOn", t.award_ref AS "awardRef", t.outcome_reason AS "outcomeReason",
  t.handover_to AS "handoverTo", t.handover_notes AS "handoverNotes", t.handover_at AS "handoverAt",
  t.project_id AS "projectId", p.name AS "projectName", t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;
const ITEM_SELECT = `
  i.id, i.tender_id AS "tenderId", i.parent_id AS "parentId", i.title, i.description, i.mandatory,
  i.not_applicable AS "notApplicable", i.na_reason AS "naReason", i.financial, i.owner_id AS "ownerId", i.priority,
  to_char(i.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(i.due, 'YYYY-MM-DD') AS due, i.status,
  i.completed_at AS "completedAt", i.evidence, i.remarks, i.position, i.created_at AS "createdAt"`;
const DOC_SELECT = `
  d.id, d.tender_id AS "tenderId", d.category, d.title, d.version, d.url, d.original_name AS "originalName",
  d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes", d.financial, to_char(d.expires_on, 'YYYY-MM-DD') AS "expiresOn",
  d.uploaded_by AS "uploadedBy", d.created_at AS "createdAt", (d.stored_name IS NOT NULL) AS "hasFile"`;

const getTender = async (ws, id) => (UUID_RE.test(id || "")
  ? (await pool.query(`SELECT ${TENDER_SELECT} FROM tenders t LEFT JOIN projects p ON p.id = t.project_id WHERE t.workspace_id = $1 AND t.id = $2`, [ws, id])).rows[0] || null
  : null);
const getItems = async (tenderId) => (await pool.query(`SELECT ${ITEM_SELECT} FROM tender_items i WHERE i.tender_id = $1 ORDER BY i.position, i.created_at`, [tenderId])).rows;
const getDocs = async (tenderId) => (await pool.query(`SELECT ${DOC_SELECT} FROM tender_documents d WHERE d.tender_id = $1 ORDER BY d.category, lower(d.title), d.version DESC`, [tenderId])).rows;
const logEvent = (tenderId, actorId, kind, message, detail = {}, itemId = null) =>
  pool.query("INSERT INTO tender_events (tender_id, item_id, kind, message, detail, actor_id) VALUES ($1, $2, $3, $4, $5, $6)", [tenderId, itemId, kind, message, detail, actorId]);

// What this member may do with this tender.
async function accessTo(req, tender) {
  const manage = canManageTenders(req.membership);
  const finance = seesTenderFinance(req.membership);
  if (manage) return { manage, finance, view: true };
  const mine = (await pool.query("SELECT 1 FROM tender_items WHERE tender_id = $1 AND owner_id = $2 LIMIT 1", [tender.id, req.user.id])).rowCount > 0;
  const handover = tender.handoverTo === req.user.id;
  return { manage: false, finance, view: mine || handover, handover };
}

const memberIds = async (ws) => new Map((await getWorkspaceMembers(ws)).map((m) => [m.id, m]));
const eligibleOwner = (members, id) => {
  const m = members.get(id);
  return m && m.role !== "executive"; // CEO/CTO are never assignees
};

function summarise(t, items, now = new Date()) {
  const progress = R.preparationProgress(items);
  const open = items.filter((i) => i.status !== "done" && !i.notApplicable);
  const today = now.toISOString().slice(0, 10);
  const next = open.filter((i) => i.mandatory).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"))[0] || null;
  return {
    progress,
    pendingItems: open.length,
    overdueItems: open.filter((i) => i.due && i.due < today).length,
    blockedItems: open.filter((i) => i.status === "blocked").length,
    nextAction: next ? { title: next.title, due: next.due, ownerId: next.ownerId } : null,
    daysRemaining: R.CLOSED.has(t.status) || t.submittedAt ? null : R.daysUntil(t.closingAt, now),
  };
}

/* ---------------- register ---------------- */

// ?status=&owner=&type=&q=&from=&to=  (from/to on closing date)
router.get("/", async (req, res, next) => {
  try {
    const ws = req.params.workspaceId;
    const manage = canManageTenders(req.membership);
    const finance = seesTenderFinance(req.membership);
    const { rows } = await pool.query(
      `SELECT ${TENDER_SELECT} FROM tenders t LEFT JOIN projects p ON p.id = t.project_id
       WHERE t.workspace_id = $1 AND ($2::boolean OR t.handover_to = $3
         OR EXISTS (SELECT 1 FROM tender_items i WHERE i.tender_id = t.id AND i.owner_id = $3))
       ORDER BY (t.status IN ('awarded','unsuccessful','no_bid','withdrawn','cancelled','deadline_missed')), t.closing_at NULLS LAST, t.created_at DESC`,
      [ws, manage, req.user.id]
    );
    const items = rows.length ? (await pool.query(`SELECT ${ITEM_SELECT} FROM tender_items i WHERE i.tender_id = ANY($1::uuid[])`, [rows.map((t) => t.id)])).rows : [];
    const byTender = new Map();
    for (const i of items) (byTender.get(i.tenderId) || byTender.set(i.tenderId, []).get(i.tenderId)).push(i);
    const q = text(req.query.q, 200).toLowerCase();
    const tenders = rows
      .filter((t) => !req.query.status || t.status === req.query.status)
      .filter((t) => !req.query.owner || t.ownerId === req.query.owner)
      .filter((t) => !req.query.type || t.tenderType === req.query.type)
      .filter((t) => !q || [t.title, t.code, t.referenceNo, t.clientAgency].some((v) => String(v).toLowerCase().includes(q)))
      .filter((t) => !req.query.from || (t.closingAt && new Date(t.closingAt).toISOString().slice(0, 10) >= req.query.from))
      .filter((t) => !req.query.to || (t.closingAt && new Date(t.closingAt).toISOString().slice(0, 10) <= req.query.to))
      .map((t) => ({ ...R.presentTender(t, { finance }), ...summarise(t, byTender.get(t.id) || []) }));
    res.json({ tenders, canManage: manage, seesFinance: finance });
  } catch (err) { next(err); }
});

// My checklist work across tenders (contributors use this like My Tasks).
router.get("/my-items", async (req, res, next) => {
  try {
    const finance = seesTenderFinance(req.membership);
    const { rows } = await pool.query(
      `SELECT ${ITEM_SELECT}, t.code AS "tenderCode", t.title AS "tenderTitle", t.closing_at AS "closingAt", t.status AS "tenderStatus"
       FROM tender_items i JOIN tenders t ON t.id = i.tender_id
       WHERE t.workspace_id = $1 AND i.owner_id = $2 AND i.status <> 'done' AND NOT i.not_applicable
         AND t.status NOT IN ('awarded','unsuccessful','no_bid','withdrawn','cancelled','deadline_missed')
       ORDER BY i.due NULLS LAST, t.closing_at NULLS LAST`,
      [req.params.workspaceId, req.user.id]
    );
    res.json({ items: rows.map((i) => R.presentItem(i, { finance })) });
  } catch (err) { next(err); }
});

// CSV export of the register, honouring finance rights (§7.4).
router.get("/export.csv", async (req, res, next) => {
  try {
    if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can export the tender register" });
    const finance = seesTenderFinance(req.membership);
    const { rows } = await pool.query(
      `SELECT ${TENDER_SELECT}, o.name AS "ownerName" FROM tenders t LEFT JOIN projects p ON p.id = t.project_id
       LEFT JOIN users o ON o.id = t.owner_id WHERE t.workspace_id = $1 ORDER BY t.code`, [req.params.workspaceId]);
    const items = rows.length ? (await pool.query(`SELECT ${ITEM_SELECT} FROM tender_items i WHERE i.tender_id = ANY($1::uuid[])`, [rows.map((t) => t.id)])).rows : [];
    const cols = [
      ["Tender ID", (t) => t.code], ["Title", (t) => t.title], ["Reference", (t) => t.referenceNo], ["Client / agency", (t) => t.clientAgency],
      ["Type", (t) => t.tenderType], ["Owner", (t) => t.ownerName || ""], ["Status", (t) => t.status], ["Bid decision", (t) => t.bidDecision],
      ["Closing", (t) => (t.closingAt ? new Date(t.closingAt).toISOString() : "")],
      ["Original closing", (t) => (t.originalClosingAt ? new Date(t.originalClosingAt).toISOString() : "")],
      ["Preparation %", (t) => { const p = R.preparationProgress(items.filter((i) => i.tenderId === t.id)); return p.percent === null ? "Not configured" : p.percent; }],
      ["Submitted", (t) => (t.submittedAt ? new Date(t.submittedAt).toISOString() : "")], ["Result date", (t) => t.resultOn || ""],
      ["Award ref", (t) => t.awardRef], ["Outcome reason", (t) => t.outcomeReason], ["Project", (t) => t.projectName || ""],
      ...(finance ? [["Currency", (t) => t.currency], ["Estimated value", (t) => t.estimatedValue ?? ""], ["Quoted amount", (t) => t.quotedAmount ?? ""],
        ["Bid security", (t) => t.bidSecurityAmount ?? ""], ["Bid security status", (t) => t.bidSecurityStatus]] : []),
    ];
    const cell = (v) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s; };
    const csv = [cols.map(([h]) => h).join(","), ...rows.map((t) => cols.map(([, f]) => cell(f(t))).join(","))].join("\r\n");
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="tender-register-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send("\ufeff" + csv);
  } catch (err) { next(err); }
});

// Who may see tender amounts (admin only; §7.1 "explicit permission").
router.put("/finance-access/:userId", async (req, res, next) => {
  try {
    if (req.membership.role !== "admin") return res.status(403).json({ error: "Only an admin can grant tender finance access" });
    const allowed = req.body?.allowed === true;
    const { rowCount } = await pool.query("UPDATE workspace_members SET tender_finance = $3 WHERE workspace_id = $1 AND user_id = $2", [req.params.workspaceId, req.params.userId, allowed]);
    if (!rowCount) return res.status(404).json({ error: "Member not found" });
    res.json({ userId: req.params.userId, tenderFinance: allowed });
  } catch (err) { next(err); }
});

/* ---------------- create / edit ---------------- */

const FIELDS = {
  title: (v) => (text(v, 300) ? { title: text(v, 300) } : { error: "Give the tender a title" }),
  referenceNo: (v) => ({ reference_no: text(v, 200) }),
  clientAgency: (v) => ({ client_agency: text(v, 300) }),
  tenderType: (v) => (R.TYPES.includes(v) ? { tender_type: v } : { error: "Unknown tender type" }),
  sourceUrl: (v) => ({ source_url: text(v, 1000) }),
  publishedOn: (v) => (v === null || v === "" ? { published_on: null } : isDate(v) ? { published_on: v } : { error: "Publication date must be YYYY-MM-DD" }),
  ownerId: () => ({}), // checked separately
  eligibilityCriteria: (v) => ({ eligibility_criteria: text(v) }),
  eligibilityFindings: (v) => ({ eligibility_findings: text(v) }),
  bidDecision: (v) => (["pending", "bid", "no_bid"].includes(v) ? { bid_decision: v } : { error: "Bid decision must be pending, bid or no_bid" }),
  decisionApprover: (v) => ({ decision_approver: text(v, 300) }),
  decisionOn: (v) => (v === null || v === "" ? { decision_on: null } : isDate(v) ? { decision_on: v } : { error: "Decision date must be YYYY-MM-DD" }),
  decisionReason: (v) => ({ decision_reason: text(v) }),
  reviewBy: (v) => ({ review_by: text(v, 300) }),
  reviewRef: (v) => ({ review_ref: text(v, 300) }),
  submittedAt: (v) => (v === null || v === "" ? { submitted_at: null } : isInstant(v) ? { submitted_at: new Date(v) } : { error: "Submission time isn't valid" }),
  submissionMethod: (v) => ({ submission_method: text(v, 200) }),
  submissionEvidence: (v) => ({ submission_evidence: text(v, 2000) }),
  acknowledgement: (v) => ({ acknowledgement: text(v, 2000) }),
  resultOn: (v) => (v === null || v === "" ? { result_on: null } : isDate(v) ? { result_on: v } : { error: "Result date must be YYYY-MM-DD" }),
  awardRef: (v) => ({ award_ref: text(v, 300) }),
  outcomeReason: (v) => ({ outcome_reason: text(v) }),
};
const FINANCE_FIELDS = {
  currency: (v) => (/^[A-Z]{3}$/.test(v || "") ? { currency: v } : { error: "Currency must be a 3-letter code" }),
  estimatedValue: (v) => { const n = money(v); return Number.isNaN(n) ? { error: "Estimated value must be a positive number" } : { estimated_value: n }; },
  quotedAmount: (v) => { const n = money(v); return Number.isNaN(n) ? { error: "Quoted amount must be a positive number" } : { quoted_amount: n }; },
  bidSecurityRequired: (v) => ({ bid_security_required: v === true }),
  bidSecurityAmount: (v) => { const n = money(v); return Number.isNaN(n) ? { error: "Bid security must be a positive number" } : { bid_security_amount: n }; },
  bidSecurityValidUntil: (v) => (v === null || v === "" ? { bid_security_valid_until: null } : isDate(v) ? { bid_security_valid_until: v } : { error: "Bid security validity must be YYYY-MM-DD" }),
  bidSecurityStatus: (v) => (["not_required", "pending", "submitted", "returned", "forfeited"].includes(v) ? { bid_security_status: v } : { error: "Unknown bid security status" }),
};

const FINANCE_COLUMNS = new Set(["currency", "estimated_value", "quoted_amount", "bid_security_required", "bid_security_amount", "bid_security_valid_until", "bid_security_status"]);

// Collect the column changes in body; null + error when something's invalid.
function readFields(body, finance) {
  const cols = {};
  for (const [key, read] of Object.entries(FIELDS)) {
    if (body[key] === undefined) continue;
    const r = read(body[key]);
    if (r.error) return { error: r.error };
    Object.assign(cols, r);
  }
  for (const [key, read] of Object.entries(FINANCE_FIELDS)) {
    if (body[key] === undefined) continue;
    if (!finance) return { error: "You don't have access to tender amounts" };
    const r = read(body[key]);
    if (r.error) return { error: r.error };
    Object.assign(cols, r);
  }
  return { cols };
}

async function nextCode(ws) {
  const year = new Date().getFullYear();
  const { rows } = await pool.query("SELECT code FROM tenders WHERE workspace_id = $1 AND code LIKE $2", [ws, `TND-${year}-%`]);
  const max = rows.reduce((m, r) => Math.max(m, Number(r.code.split("-")[2]) || 0), 0);
  return `TND-${year}-${String(max + 1).padStart(3, "0")}`;
}

router.post("/", async (req, res, next) => {
  try {
    if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can register tenders" });
    const ws = req.params.workspaceId;
    const body = req.body || {};
    const { cols, error } = readFields({ tenderType: "development", ...body, title: body.title ?? "" }, seesTenderFinance(req.membership));
    if (error) return res.status(400).json({ error });
    if (body.closingAt !== undefined && body.closingAt !== null && !isInstant(body.closingAt)) return res.status(400).json({ error: "Closing date/time isn't valid" });
    const members = await memberIds(ws);
    const ownerId = body.ownerId || req.user.id;
    if (!eligibleOwner(members, ownerId)) return res.status(400).json({ error: "The owner must be a member of this workspace" });
    const closing = body.closingAt ? new Date(body.closingAt) : null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const code = await nextCode(ws);
        const names = ["workspace_id", "code", "owner_id", "closing_at", "original_closing_at", "created_by", ...Object.keys(cols)];
        const values = [ws, code, ownerId, closing, closing, req.user.id, ...Object.values(cols)];
        const { rows } = await pool.query(
          `INSERT INTO tenders (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, values);
        await logEvent(rows[0].id, req.user.id, "status", `Registered as ${code}`, { to: "identified" });
        if (ownerId !== req.user.id) await notify({ userId: ownerId, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `You own tender ${code}: ${cols.title}` });
        const tender = await getTender(ws, rows[0].id);
        return res.status(201).json({ tender: R.presentTender(tender, { finance: seesTenderFinance(req.membership) }) });
      } catch (err) {
        if (err.code !== "23505") throw err; // code taken by a parallel insert: try the next one
      }
    }
    res.status(409).json({ error: "Couldn't allocate a tender ID, please try again" });
  } catch (err) { next(err); }
});

router.get("/:tenderId", async (req, res, next) => {
  try {
    const tender = await getTender(req.params.workspaceId, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    const access = await accessTo(req, tender);
    if (!access.view) return res.status(404).json({ error: "Tender not found" });
    const [items, docs, events] = await Promise.all([
      getItems(tender.id), getDocs(tender.id),
      pool.query(`SELECT e.id, e.kind, e.message, e.detail, e.item_id AS "itemId", e.actor_id AS "actorId", u.name AS "actorName", e.created_at AS "createdAt"
                  FROM tender_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.tender_id = $1 ORDER BY e.created_at DESC LIMIT 200`, [tender.id]),
    ]);
    const finance = access.finance;
    res.json({
      tender: { ...R.presentTender(tender, { finance }), ...summarise(tender, items) },
      items: items.map((i) => R.presentItem(i, { finance })),
      documents: docs.filter((d) => finance || !d.financial),
      events: access.manage ? events.rows.filter((e) => finance || e.kind !== "finance") : [],
      access: { manage: access.manage, finance, handover: tender.handoverTo === req.user.id },
    });
  } catch (err) { next(err); }
});

router.patch("/:tenderId", async (req, res, next) => {
  try {
    const ws = req.params.workspaceId;
    const tender = await getTender(ws, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can change tender details" });
    const finance = seesTenderFinance(req.membership);
    const body = req.body || {};
    const { cols, error } = readFields(body, finance);
    if (error) return res.status(400).json({ error });

    // Owner
    if (body.ownerId !== undefined) {
      if (!eligibleOwner(await memberIds(ws), body.ownerId)) return res.status(400).json({ error: "The owner must be a member of this workspace" });
      cols.owner_id = body.ownerId;
    }
    // Deadline: keep the original, record the revision and why (§7.2).
    let deadlineChange = null;
    if (body.closingAt !== undefined) {
      if (body.closingAt !== null && !isInstant(body.closingAt)) return res.status(400).json({ error: "Closing date/time isn't valid" });
      const nextClosing = body.closingAt ? new Date(body.closingAt) : null;
      const prev = tender.closingAt ? new Date(tender.closingAt).getTime() : null;
      if ((nextClosing ? nextClosing.getTime() : null) !== prev) {
        if (prev !== null && !text(body.deadlineReason)) return res.status(400).json({ error: "Give the reason the deadline changed" });
        cols.closing_at = nextClosing;
        if (!tender.originalClosingAt) cols.original_closing_at = nextClosing;
        deadlineChange = { from: tender.closingAt, to: nextClosing, reason: text(body.deadlineReason) };
      }
    }
    // Status: check the tender as it will be after this save.
    const nextStatus = body.status !== undefined && body.status !== tender.status ? body.status : null;
    if (body.bidDecision === "no_bid" && !nextStatus && !R.CLOSED.has(tender.status)) {
      return res.status(400).json({ error: "Set the status to No-bid together with a no-bid decision" });
    }
    if (nextStatus) {
      const merged = { ...tender };
      for (const [k, read] of Object.entries(FIELDS)) if (body[k] !== undefined) merged[k] = body[k];
      if (nextStatus === "no_bid") { merged.bidDecision = "no_bid"; cols.bid_decision = "no_bid"; }
      const err = R.statusError(nextStatus, merged, await getItems(tender.id));
      if (err) return res.status(400).json({ error: err });
      cols.status = nextStatus;
    }
    if (!Object.keys(cols).length) return res.json({ tender: R.presentTender(tender, { finance }) });
    cols.updated_at = new Date();
    const names = Object.keys(cols);
    await pool.query(`UPDATE tenders SET ${names.map((n, i) => `${n} = $${i + 3}`).join(", ")} WHERE workspace_id = $1 AND id = $2`,
      [ws, tender.id, ...Object.values(cols)]);

    if (deadlineChange) await logEvent(tender.id, req.user.id, "deadline", `Deadline changed${deadlineChange.reason ? `: ${deadlineChange.reason}` : ""}`, deadlineChange);
    if (nextStatus) await logEvent(tender.id, req.user.id, "status", `Status: ${tender.status} → ${nextStatus}${body.outcomeReason ? ` (${text(body.outcomeReason, 300)})` : ""}`, { from: tender.status, to: nextStatus });
    if (body.bidDecision !== undefined && body.bidDecision !== tender.bidDecision) await logEvent(tender.id, req.user.id, "decision", `Bid decision: ${body.bidDecision}${body.decisionReason ? ` (${text(body.decisionReason, 300)})` : ""}`, { decision: body.bidDecision });
    // Edits to amounts are logged as "finance" so people without finance
    // rights don't see them in the history either.
    const changed = Object.keys(cols).filter((c) => !["updated_at", "status", "closing_at", "original_closing_at", "bid_decision"].includes(c));
    const financeCols = changed.filter((c) => FINANCE_COLUMNS.has(c));
    const otherCols = changed.filter((c) => !FINANCE_COLUMNS.has(c));
    if (financeCols.length) await logEvent(tender.id, req.user.id, "finance", `Updated ${financeCols.map((c) => c.replace(/_/g, " ")).join(", ")}`);
    if (otherCols.length) await logEvent(tender.id, req.user.id, "edit", `Updated ${otherCols.map((c) => c.replace(/_/g, " ")).join(", ")}`);
    if (body.ownerId && body.ownerId !== tender.ownerId && body.ownerId !== req.user.id) {
      await notify({ userId: body.ownerId, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `You now own tender ${tender.code}: ${tender.title}` });
    }
    res.json({ tender: R.presentTender(await getTender(ws, tender.id), { finance }) });
  } catch (err) { next(err); }
});

router.delete("/:tenderId", async (req, res, next) => {
  try {
    const tender = await getTender(req.params.workspaceId, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    if (req.membership.role !== "admin") return res.status(403).json({ error: "Only an admin can delete a tender. Close it with a status instead." });
    if (tender.projectId) return res.status(409).json({ error: "This tender became a project; it can't be deleted" });
    await pool.query("DELETE FROM tenders WHERE id = $1", [tender.id]);
    res.status(204).end();
  } catch (err) { next(err); }
});

/* ---------------- checklist ---------------- */

router.post("/:tenderId/items", async (req, res, next) => {
  try {
    const ws = req.params.workspaceId;
    const tender = await getTender(ws, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can add checklist items" });
    const b = req.body || {};
    const title = text(b.title, 300);
    if (!title) return res.status(400).json({ error: "Give the item a title" });
    if (b.parentId) {
      const parent = (await pool.query("SELECT parent_id FROM tender_items WHERE id = $1 AND tender_id = $2", [b.parentId, tender.id])).rows[0];
      if (!parent) return res.status(400).json({ error: "Parent item not found" });
      if (parent.parent_id) return res.status(400).json({ error: "Sub-items can't have their own sub-items" });
    }
    if (b.ownerId && !eligibleOwner(await memberIds(ws), b.ownerId)) return res.status(400).json({ error: "The owner must be a member of this workspace (not CEO/CTO)" });
    for (const k of ["due", "plannedStart"]) if (b[k] && !isDate(b[k])) return res.status(400).json({ error: `${k} must be YYYY-MM-DD` });
    const priority = ["low", "medium", "high"].includes(b.priority) ? b.priority : "medium";
    const pos = (await pool.query("SELECT COALESCE(max(position), 0) + 1 AS n FROM tender_items WHERE tender_id = $1", [tender.id])).rows[0].n;
    const { rows } = await pool.query(
      `INSERT INTO tender_items (tender_id, parent_id, title, description, mandatory, financial, owner_id, priority, planned_start, due, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [tender.id, b.parentId || null, title, text(b.description), b.mandatory !== false, b.financial === true, b.ownerId || null, priority, b.plannedStart || null, b.due || null, pos]);
    await logEvent(tender.id, req.user.id, "item", `Added ${b.mandatory === false ? "optional" : "mandatory"} item "${title}"`, {}, rows[0].id);
    if (b.ownerId && b.ownerId !== req.user.id) {
      await notify({ userId: b.ownerId, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `${tender.code}: you were assigned "${title}"${b.due ? `, due ${b.due}` : ""}` });
    }
    const item = (await pool.query(`SELECT ${ITEM_SELECT} FROM tender_items i WHERE i.id = $1`, [rows[0].id])).rows[0];
    res.status(201).json({ item });
  } catch (err) { next(err); }
});

// Procurement changes anything; the item's owner updates progress
// (status, evidence, remarks) on their own item.
router.patch("/:tenderId/items/:itemId", async (req, res, next) => {
  try {
    const ws = req.params.workspaceId;
    const tender = await getTender(ws, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    const item = (await pool.query(`SELECT ${ITEM_SELECT} FROM tender_items i WHERE i.id = $1 AND i.tender_id = $2`, [req.params.itemId, tender.id])).rows[0];
    if (!item) return res.status(404).json({ error: "Item not found" });
    const manage = canManageTenders(req.membership);
    const owner = item.ownerId === req.user.id;
    if (!manage && !owner) return res.status(403).json({ error: "Only Procurement or this item's owner can update it" });
    if (item.financial && !seesTenderFinance(req.membership) && !owner) return res.status(403).json({ error: "This is a financial item" });
    const b = req.body || {};
    const ownerFields = ["status", "evidence", "remarks"];
    if (!manage && Object.keys(b).some((k) => !ownerFields.includes(k))) return res.status(403).json({ error: "You can update the status, evidence and remarks of your item" });
    if (R.CLOSED.has(tender.status) && !manage) return res.status(400).json({ error: "This tender is closed" });

    const cols = {};
    if (b.title !== undefined) { if (!text(b.title, 300)) return res.status(400).json({ error: "Title can't be empty" }); cols.title = text(b.title, 300); }
    if (b.description !== undefined) cols.description = text(b.description);
    if (b.mandatory !== undefined) cols.mandatory = b.mandatory === true;
    if (b.financial !== undefined) cols.financial = b.financial === true;
    if (b.priority !== undefined) { if (!["low", "medium", "high"].includes(b.priority)) return res.status(400).json({ error: "Unknown priority" }); cols.priority = b.priority; }
    for (const [k, c] of [["due", "due"], ["plannedStart", "planned_start"]]) {
      if (b[k] !== undefined) { if (b[k] && !isDate(b[k])) return res.status(400).json({ error: `${k} must be YYYY-MM-DD` }); cols[c] = b[k] || null; }
    }
    if (b.notApplicable !== undefined) {
      if (b.notApplicable === true && !text(b.naReason)) return res.status(400).json({ error: "Give the reason this item doesn't apply" });
      cols.not_applicable = b.notApplicable === true;
      cols.na_reason = b.notApplicable === true ? text(b.naReason) : "";
    }
    if (b.ownerId !== undefined) {
      if (b.ownerId && !eligibleOwner(await memberIds(ws), b.ownerId)) return res.status(400).json({ error: "The owner must be a member of this workspace (not CEO/CTO)" });
      cols.owner_id = b.ownerId || null;
    }
    if (b.evidence !== undefined) cols.evidence = text(b.evidence, 2000);
    if (b.remarks !== undefined) cols.remarks = text(b.remarks, 2000);
    if (b.status !== undefined && b.status !== item.status) {
      if (!["todo", "in_progress", "blocked", "done"].includes(b.status)) return res.status(400).json({ error: "Unknown status" });
      cols.status = b.status;
      cols.completed_at = b.status === "done" ? new Date() : null;
    }
    if (!Object.keys(cols).length) return res.json({ item });
    const names = Object.keys(cols);
    await pool.query(`UPDATE tender_items SET ${names.map((n, i) => `${n} = $${i + 2}`).join(", ")} WHERE id = $1`, [item.id, ...Object.values(cols)]);
    await pool.query("UPDATE tenders SET updated_at = now() WHERE id = $1", [tender.id]);

    // History, and the people who need to know (§7.3, §7.4).
    if (cols.status) {
      const verb = cols.status === "done" ? "completed" : item.status === "done" ? "reopened" : `set to ${cols.status.replace("_", " ")}`;
      await logEvent(tender.id, req.user.id, "item", `"${item.title}" ${verb}`, { from: item.status, to: cols.status }, item.id);
      if ((cols.status === "done" || item.status === "done") && tender.ownerId && tender.ownerId !== req.user.id) {
        await notify({ userId: tender.ownerId, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `${tender.code}: "${item.title}" was ${verb} by ${req.user.name}` });
      }
      if (item.status === "done" && cols.status !== "done" && item.ownerId && item.ownerId !== req.user.id) {
        await notify({ userId: item.ownerId, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `${tender.code}: "${item.title}" was reopened${b.remarks ? `: ${text(b.remarks, 200)}` : ""}` });
      }
    }
    if (cols.owner_id && cols.owner_id !== item.ownerId) {
      await logEvent(tender.id, req.user.id, "item", `"${item.title}" reassigned`, { from: item.ownerId, to: cols.owner_id }, item.id);
      if (cols.owner_id !== req.user.id) await notify({ userId: cols.owner_id, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `${tender.code}: you were assigned "${cols.title || item.title}"` });
    }
    if (cols.not_applicable !== undefined && cols.not_applicable !== item.notApplicable) {
      await logEvent(tender.id, req.user.id, "item", `"${item.title}" marked ${cols.not_applicable ? `not applicable: ${cols.na_reason}` : "applicable again"}`, {}, item.id);
    }
    const saved = (await pool.query(`SELECT ${ITEM_SELECT} FROM tender_items i WHERE i.id = $1`, [item.id])).rows[0];
    res.json({ item: R.presentItem(saved, { finance: seesTenderFinance(req.membership) }) });
  } catch (err) { next(err); }
});

router.delete("/:tenderId/items/:itemId", async (req, res, next) => {
  try {
    const tender = await getTender(req.params.workspaceId, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can remove checklist items" });
    const { rows } = await pool.query("DELETE FROM tender_items WHERE id = $1 AND tender_id = $2 RETURNING title", [req.params.itemId, tender.id]);
    if (!rows[0]) return res.status(404).json({ error: "Item not found" });
    await logEvent(tender.id, req.user.id, "item", `Removed item "${rows[0].title}"`);
    res.status(204).end();
  } catch (err) { next(err); }
});

/* ---------------- documents ---------------- */

const docUpload = makeUploader({
  destinationFn: (req) => path.join(UPLOAD_ROOT, "tenders", req.params.tenderId),
  allowedExtensions: DOCUMENT_EXTENSIONS,
  maxBytes: 25 * 1024 * 1024,
});

router.post("/:tenderId/documents", (req, res, next) => {
  if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can add tender documents" });
  docUpload.single("file")(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });
    try {
      const tender = await getTender(req.params.workspaceId, req.params.tenderId);
      if (!tender) return res.status(404).json({ error: "Tender not found" });
      const b = req.body || {};
      const category = R.DOC_CATEGORIES.includes(b.category) ? b.category : "other";
      const title = text(b.title, 300) || req.file?.originalname || "";
      const url = text(b.url, 1000);
      if (!title) return res.status(400).json({ error: "Give the document a title" });
      if (!req.file && !url) return res.status(400).json({ error: "Attach a file or give a link" });
      if (url && !/^https?:\/\//i.test(url)) return res.status(400).json({ error: "Links must start with http:// or https://" });
      if (b.expiresOn && !isDate(b.expiresOn)) return res.status(400).json({ error: "Expiry must be YYYY-MM-DD" });
      const financial = R.FINANCIAL_DOC_CATEGORIES.has(category) || b.financial === "true" || b.financial === true;
      if (financial && !seesTenderFinance(req.membership)) return res.status(403).json({ error: "You don't have access to financial documents" });
      const version = (await pool.query("SELECT COALESCE(max(version), 0) + 1 AS v FROM tender_documents WHERE tender_id = $1 AND category = $2 AND lower(title) = lower($3)", [tender.id, category, title])).rows[0].v;
      const { rows } = await pool.query(
        `INSERT INTO tender_documents (tender_id, category, title, version, url, stored_name, original_name, mime_type, size_bytes, financial, expires_on, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [tender.id, category, title, version, url, req.file?.filename || null, req.file?.originalname || null, req.file?.mimetype || null, req.file?.size || null, financial, b.expiresOn || null, req.user.id]);
      await logEvent(tender.id, req.user.id, financial ? "finance" : "document", `Added ${title} (v${version})`);
      const doc = (await pool.query(`SELECT ${DOC_SELECT} FROM tender_documents d WHERE d.id = $1`, [rows[0].id])).rows[0];
      res.status(201).json({ document: doc });
    } catch (err) { next(err); }
  });
});

router.get("/:tenderId/documents/:docId/file", async (req, res, next) => {
  try {
    const tender = await getTender(req.params.workspaceId, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    const access = await accessTo(req, tender);
    const doc = (await pool.query("SELECT * FROM tender_documents WHERE id = $1 AND tender_id = $2", [req.params.docId, tender.id])).rows[0];
    if (!access.view || !doc || !doc.stored_name || (doc.financial && !access.finance)) return res.status(404).json({ error: "Document not found" });
    const file = path.join(UPLOAD_ROOT, "tenders", tender.id, path.basename(doc.stored_name));
    if (!fs.existsSync(file)) return res.status(404).json({ error: "The file is missing on the server" });
    res.set("Content-Disposition", `attachment; filename="${encodeURIComponent(doc.original_name || doc.title)}"`);
    res.sendFile(file);
  } catch (err) { next(err); }
});

router.delete("/:tenderId/documents/:docId", async (req, res, next) => {
  try {
    const tender = await getTender(req.params.workspaceId, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can remove tender documents" });
    const { rows } = await pool.query("DELETE FROM tender_documents WHERE id = $1 AND tender_id = $2 RETURNING title, version, stored_name, financial", [req.params.docId, tender.id]);
    if (!rows[0]) return res.status(404).json({ error: "Document not found" });
    if (rows[0].financial && !seesTenderFinance(req.membership)) return res.status(403).json({ error: "You don't have access to financial documents" });
    if (rows[0].stored_name) fs.rm(path.join(UPLOAD_ROOT, "tenders", tender.id, path.basename(rows[0].stored_name)), { force: true }, () => {});
    await logEvent(tender.id, req.user.id, rows[0].financial ? "finance" : "document", `Removed ${rows[0].title} (v${rows[0].version})`);
    res.status(204).end();
  } catch (err) { next(err); }
});

/* ---------------- award handover (§7.5) ---------------- */

router.post("/:tenderId/handover", async (req, res, next) => {
  try {
    const ws = req.params.workspaceId;
    const tender = await getTender(ws, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    if (!canManageTenders(req.membership)) return res.status(403).json({ error: "Only Procurement can hand a tender over" });
    if (tender.status !== "awarded") return res.status(400).json({ error: "Only an awarded tender can be handed over" });
    if (tender.projectId) return res.status(409).json({ error: "This tender is already a project" });
    const to = (await memberIds(ws)).get(req.body?.handoverTo);
    if (!to || !["pm", "admin"].includes(to.role)) return res.status(400).json({ error: "Hand over to a PM (or the designated BDM, who holds the PM role)" });
    await pool.query("UPDATE tenders SET handover_to = $2, handover_notes = $3, handover_at = now(), updated_at = now() WHERE id = $1", [tender.id, to.id, text(req.body?.notes)]);
    await logEvent(tender.id, req.user.id, "handover", `Handed over to ${to.name}`, { to: to.id });
    await notify({ userId: to.id, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `${tender.code} "${tender.title}" was awarded and handed over to you. Create the project from the Tenders page.` });
    res.json({ tender: R.presentTender(await getTender(ws, tender.id), { finance: seesTenderFinance(req.membership) }) });
  } catch (err) { next(err); }
});

// The PM it was handed to (or an admin) creates the project. Exactly once.
router.post("/:tenderId/convert", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const ws = req.params.workspaceId;
    const tender = await getTender(ws, req.params.tenderId);
    if (!tender) return res.status(404).json({ error: "Tender not found" });
    if (req.membership.role !== "admin" && tender.handoverTo !== req.user.id) return res.status(403).json({ error: "Only the PM this tender was handed to can create its project" });
    if (tender.status !== "awarded") return res.status(400).json({ error: "Only an awarded tender becomes a project" });
    if (!tender.handoverTo) return res.status(400).json({ error: "Procurement hasn't handed this tender over yet" });
    const b = req.body || {};
    for (const k of ["startDate", "deadline"]) if (b[k] && !isDate(b[k])) return res.status(400).json({ error: `${k} must be YYYY-MM-DD` });

    // Lock the tender row so two clicks can't both create a project.
    await client.query("BEGIN");
    const locked = (await client.query("SELECT project_id FROM tenders WHERE id = $1 FOR UPDATE", [tender.id])).rows[0];
    if (locked.project_id) { await client.query("ROLLBACK"); return res.status(409).json({ error: "This tender is already a project" }); }
    const project = await createProject({
      workspaceId: ws, name: text(b.name, 200) || tender.title,
      description: [tender.awardRef && `Award / LOI: ${tender.awardRef}`, tender.referenceNo && `Tender ref: ${tender.referenceNo}`, `From tender ${tender.code}`, tender.handoverNotes].filter(Boolean).join("\n"),
      deadline: b.deadline || null, startDate: b.startDate || null, createdBy: req.user.id, memberIds: [tender.handoverTo],
      clientName: tender.clientAgency, projectType: R.PROJECT_TYPE[tender.tenderType], contractRef: tender.awardRef,
    });
    await setProjectLead(project.id, tender.handoverTo);
    await client.query("UPDATE tenders SET project_id = $2, updated_at = now() WHERE id = $1", [tender.id, project.id]);
    await client.query("COMMIT");
    await logEvent(tender.id, req.user.id, "handover", `Project created: ${project.name}`, { projectId: project.id });
    if (tender.ownerId && tender.ownerId !== req.user.id) {
      await notify({ userId: tender.ownerId, type: "tender", taskId: null, taskTitle: null, workspaceId: ws, message: `${tender.code} is now the project "${project.name}"` });
    }
    broadcastProjectsChanged(ws);
    res.status(201).json({ project, tender: R.presentTender(await getTender(ws, tender.id), { finance: seesTenderFinance(req.membership) }) });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") return res.status(409).json({ error: "This tender is already a project" });
    next(err);
  } finally {
    client.release();
  }
});

module.exports = router;
module.exports.summarise = summarise;
