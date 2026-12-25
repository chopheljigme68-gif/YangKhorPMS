const express = require("express");
const {
  getPaymentMilestones, getPaymentMilestoneById, createPaymentMilestone, updatePaymentMilestone, deletePaymentMilestone,
  getReceipts, addReceipt, getReceiptById, deleteReceipt, getProjectContracts, setProjectContract,
  getProjectById, getProjectsForWorkspace, getProjectPlannerIds,
} = require("../db");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, requireRole } = require("../middleware/workspace");
const { FINANCE_ROLES, PAYMENT_STATUS_ROLES, canPlanProject } = require("../utils/roles");
const { notify, broadcastPaymentsChanged } = require("../utils/notify");
const { localDateStr } = require("../utils/recurrence");

// Payment milestones (BR-07, section 5.1). Accounts maintains them; CEO/CTO
// read them with amounts; a project's PM/BA see status only. Everyone else,
// the admin included, sees nothing here.
const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const STATUS_LABEL = { scheduled: "Scheduled", invoiced: "Invoiced", partially_paid: "Partially Paid", paid: "Paid" };

// Paid only once verified receipts cover the approved amount.
function paymentStatus(m) {
  if (m.amount > 0 && m.received >= m.amount) return "paid";
  if (m.received > 0) return "partially_paid";
  if (m.invoicedOn) return "invoiced";
  return "scheduled";
}

function withStatus(m, today) {
  const status = paymentStatus(m);
  return { ...m, status, overdue: status !== "paid" && Boolean(m.dueDate) && m.dueDate < today };
}

// What a PM/BA may see. A whitelist, so a column added to the query later
// can never leak through by default.
const statusOnly = (m) => ({
  id: m.id, projectId: m.projectId, projectName: m.projectName, projectIdentifier: m.projectIdentifier,
  title: m.title, deliverable: m.deliverable, dueDate: m.dueDate, status: m.status, overdue: m.overdue,
});

const isAmount = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e12;

function milestoneError(body, { partial }) {
  const { title, deliverable, dueDate, amount, invoiceNo, invoicedOn } = body;
  if (!partial || title !== undefined) {
    if (!title || !String(title).trim()) return "Give the milestone a name";
    if (String(title).length > 200) return "Keep the name under 200 characters";
  }
  if (!partial || amount !== undefined) {
    if (!isAmount(amount)) return "Amount must be a number of zero or more";
  }
  if (deliverable !== undefined && String(deliverable).length > 500) return "Keep the deliverable under 500 characters";
  if (invoiceNo !== undefined && String(invoiceNo).length > 80) return "Keep the invoice number under 80 characters";
  for (const [label, v] of [["Due date", dueDate], ["Invoice date", invoicedOn]]) {
    if (v && !DATE_RE.test(v)) return `${label} must be a date`;
  }
  return null;
}

async function loadMilestone(req, res) {
  const m = await getPaymentMilestoneById(req.params.id);
  if (!m) { res.status(404).json({ error: "Payment milestone not found" }); return null; }
  const project = await getProjectById(m.projectId);
  if (!project || project.workspaceId !== req.params.workspaceId) { res.status(404).json({ error: "Payment milestone not found" }); return null; }
  return m;
}

// Tell the project's PM/BA when its payment status moves. No amounts.
async function announceStatus(req, before, after) {
  if (before.status === after.status) return;
  for (const userId of await getProjectPlannerIds(after.projectId)) {
    await notify({
      userId, type: "payment", taskId: null, taskTitle: null, workspaceId: req.params.workspaceId,
      message: `Payment milestone "${after.title}" (${after.projectName}) is now ${STATUS_LABEL[after.status]}`,
    });
  }
}

router.get("/", async (req, res, next) => {
  try {
    const { role } = req.membership;
    const canSeeAmounts = FINANCE_ROLES.includes(role);
    if (!canSeeAmounts && !PAYMENT_STATUS_ROLES.includes(role)) {
      return res.status(403).json({ error: "Your role doesn't have access to payment information" });
    }
    const today = localDateStr();
    const rows = (await getPaymentMilestones(req.params.workspaceId, req.query.projectId || null)).map((m) => withStatus(m, today));
    if (canSeeAmounts) return res.json({ milestones: rows, amounts: true });

    // PM/BA: only the projects they run, and never an amount.
    const planned = new Set(
      (await getProjectsForWorkspace(req.params.workspaceId))
        .filter((p) => canPlanProject(req.membership, p, req.user.id))
        .map((p) => p.id)
    );
    res.json({ milestones: rows.filter((m) => planned.has(m.projectId)).map(statusOnly), amounts: false });
  } catch (err) { next(err); }
});

router.get("/contracts", requireRole(...FINANCE_ROLES), async (req, res, next) => {
  try {
    res.json({ contracts: await getProjectContracts(req.params.workspaceId) });
  } catch (err) { next(err); }
});

router.put("/contracts/:projectId", requireRole("accounts"), async (req, res, next) => {
  try {
    const project = await getProjectById(req.params.projectId);
    if (!project || project.workspaceId !== req.params.workspaceId) return res.status(404).json({ error: "Project not found" });
    const { contractValue, currency } = req.body || {};
    if (contractValue !== undefined && contractValue !== null && !isAmount(contractValue)) {
      return res.status(400).json({ error: "Contract value must be a number of zero or more" });
    }
    if (currency !== undefined && !CURRENCY_RE.test(String(currency))) return res.status(400).json({ error: "Currency must be a 3-letter code, e.g. BTN" });
    await setProjectContract(project.id, { contractValue, currency });
    broadcastPaymentsChanged(req.params.workspaceId);
    res.json({ contracts: await getProjectContracts(req.params.workspaceId) });
  } catch (err) { next(err); }
});

router.post("/milestones", requireRole("accounts"), async (req, res, next) => {
  try {
    const body = req.body || {};
    const project = body.projectId ? await getProjectById(body.projectId) : null;
    if (!project || project.workspaceId !== req.params.workspaceId) return res.status(400).json({ error: "Choose a project" });
    const invalid = milestoneError(body, { partial: false });
    if (invalid) return res.status(400).json({ error: invalid });
    const created = await createPaymentMilestone({
      projectId: project.id, title: String(body.title).trim(), deliverable: body.deliverable ? String(body.deliverable).trim() : "",
      dueDate: body.dueDate || null, amount: body.amount, invoiceNo: body.invoiceNo ? String(body.invoiceNo).trim() : "",
      invoicedOn: body.invoicedOn || null, createdBy: req.user.id,
    });
    broadcastPaymentsChanged(req.params.workspaceId);
    res.status(201).json({ milestone: withStatus(created, localDateStr()) });
  } catch (err) { next(err); }
});

router.patch("/milestones/:id", requireRole("accounts"), async (req, res, next) => {
  try {
    const existing = await loadMilestone(req, res);
    if (!existing) return;
    const body = req.body || {};
    const invalid = milestoneError(body, { partial: true });
    if (invalid) return res.status(400).json({ error: invalid });
    const patch = {};
    for (const key of ["title", "deliverable", "dueDate", "amount", "invoiceNo", "invoicedOn"]) {
      if (body[key] !== undefined) patch[key] = typeof body[key] === "string" ? body[key].trim() : body[key];
    }
    const today = localDateStr();
    const updated = withStatus(await updatePaymentMilestone(existing.id, patch), today);
    await announceStatus(req, withStatus(existing, today), updated);
    broadcastPaymentsChanged(req.params.workspaceId);
    res.json({ milestone: updated });
  } catch (err) { next(err); }
});

router.delete("/milestones/:id", requireRole("accounts"), async (req, res, next) => {
  try {
    const existing = await loadMilestone(req, res);
    if (!existing) return;
    await deletePaymentMilestone(existing.id);
    broadcastPaymentsChanged(req.params.workspaceId);
    res.status(204).end();
  } catch (err) { next(err); }
});

router.get("/milestones/:id/receipts", requireRole(...FINANCE_ROLES), async (req, res, next) => {
  try {
    const existing = await loadMilestone(req, res);
    if (!existing) return;
    res.json({ receipts: await getReceipts(existing.id) });
  } catch (err) { next(err); }
});

// A verified receipt. Accounts records it; it can't take a milestone past
// its approved amount (correct a mistake by deleting the receipt).
router.post("/milestones/:id/receipts", requireRole("accounts"), async (req, res, next) => {
  try {
    const existing = await loadMilestone(req, res);
    if (!existing) return;
    const { amount, receivedOn, reference } = req.body || {};
    if (!isAmount(amount) || amount === 0) return res.status(400).json({ error: "Amount must be more than zero" });
    if (!receivedOn || !DATE_RE.test(receivedOn)) return res.status(400).json({ error: "Give the date it was received" });
    if (receivedOn > localDateStr()) return res.status(400).json({ error: "A receipt can't be dated in the future" });
    if (reference !== undefined && String(reference).length > 120) return res.status(400).json({ error: "Keep the reference under 120 characters" });
    const outstanding = Math.round((existing.amount - existing.received) * 100) / 100;
    if (amount > outstanding + 0.005) {
      return res.status(400).json({ error: `That's more than the ${outstanding.toFixed(2)} still outstanding on this milestone` });
    }
    await addReceipt({ milestoneId: existing.id, amount, receivedOn, reference: reference ? String(reference).trim() : "", verifiedBy: req.user.id });
    const today = localDateStr();
    const updated = withStatus(await getPaymentMilestoneById(existing.id), today);
    await announceStatus(req, withStatus(existing, today), updated);
    broadcastPaymentsChanged(req.params.workspaceId);
    res.status(201).json({ milestone: updated, receipts: await getReceipts(existing.id) });
  } catch (err) { next(err); }
});

router.delete("/receipts/:receiptId", requireRole("accounts"), async (req, res, next) => {
  try {
    const receipt = await getReceiptById(req.params.receiptId);
    if (!receipt) return res.status(404).json({ error: "Receipt not found" });
    req.params.id = receipt.milestoneId;
    const existing = await loadMilestone(req, res);
    if (!existing) return;
    await deleteReceipt(receipt.id);
    const today = localDateStr();
    const updated = withStatus(await getPaymentMilestoneById(existing.id), today);
    await announceStatus(req, withStatus(existing, today), updated);
    broadcastPaymentsChanged(req.params.workspaceId);
    res.json({ milestone: updated, receipts: await getReceipts(existing.id) });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.paymentStatus = paymentStatus;
