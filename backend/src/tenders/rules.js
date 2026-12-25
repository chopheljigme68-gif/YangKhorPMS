// Tender rules (BRD v2.2 §7). Pure functions: no database, no requests.

const TYPES = ["development", "enhancement", "amc", "consultancy", "supply", "other"];

// §7.2, in pipeline order. The last four are exceptions that end a tender.
const STATUSES = [
  "identified", "eligibility", "bid_decision", "in_preparation", "internal_review", "ready",
  "submitted", "under_evaluation", "awarded", "unsuccessful",
  "no_bid", "withdrawn", "cancelled", "deadline_missed",
];
const CLOSED = new Set(["awarded", "unsuccessful", "no_bid", "withdrawn", "cancelled", "deadline_missed"]);
const NEEDS_REASON = new Set(["unsuccessful", "no_bid", "withdrawn", "cancelled", "deadline_missed"]);
const AFTER_SUBMISSION = new Set(["submitted", "under_evaluation", "awarded", "unsuccessful"]);

const DOC_CATEGORIES = [
  "tor_rfp", "amendment", "eligibility", "certificate", "cv", "experience",
  "technical_proposal", "financial_proposal", "bid_security", "submission_receipt", "other",
];
// These are financial whatever the uploader ticks.
const FINANCIAL_DOC_CATEGORIES = new Set(["financial_proposal", "bid_security"]);

// Tender type -> project type when an award becomes a project.
const PROJECT_TYPE = { development: "new_development", enhancement: "enhancement", amc: "amc", consultancy: "new_development", supply: "new_development", other: "new_development" };

// Preparation progress (§7.3): completed applicable mandatory LEAF items /
// applicable mandatory leaf items. Parents never count (no double counting);
// optional and not-applicable items are left out. No mandatory items means
// "not configured" (null), never 100%.
function preparationProgress(items) {
  const hasChildren = new Set(items.filter((i) => i.parentId).map((i) => i.parentId));
  const counted = items.filter((i) => !hasChildren.has(i.id) && i.mandatory && !i.notApplicable);
  if (!counted.length) return { percent: null, done: 0, total: 0 };
  const done = counted.filter((i) => i.status === "done").length;
  return { percent: Math.round((done / counted.length) * 100), done, total: counted.length };
}

// Win rate (§7.4): awarded / (awarded + unsuccessful). null = N/A.
function winRate(tenders) {
  const awarded = tenders.filter((t) => t.status === "awarded").length;
  const lost = tenders.filter((t) => t.status === "unsuccessful").length;
  return awarded + lost ? Math.round((awarded / (awarded + lost)) * 100) : null;
}

// Can a tender move to `next`, given the tender as it will be saved and its
// checklist? Returns an error message, or null when it may.
function statusError(next, t, items) {
  if (!STATUSES.includes(next)) return `Unknown status "${next}"`;
  if (t.projectId && next !== "awarded") return "This tender is already linked to a project, so it stays Awarded";
  if (NEEDS_REASON.has(next) && !String(t.outcomeReason || "").trim()) return "Record the reason for this outcome";
  if (["in_preparation", "internal_review", "ready", ...AFTER_SUBMISSION].includes(next) && t.bidDecision !== "bid") {
    return "Record a Bid decision before preparing or submitting";
  }
  if (next === "ready") {
    const p = preparationProgress(items);
    if (p.percent === null) return "Set up the checklist first: there are no mandatory items";
    if (p.percent < 100) return `Mandatory checklist isn't complete (${p.done} of ${p.total} done)`;
    if (!String(t.reviewBy || "").trim()) return "Record who reviewed and authorised the bid";
  }
  // Submission needs evidence and the actual time, not just 100% preparation.
  if (AFTER_SUBMISSION.has(next) && (!t.submittedAt || !String(t.submissionEvidence || "").trim())) {
    return "Record the actual submission date/time and the submission evidence";
  }
  if (next === "awarded" && (!t.resultOn || !String(t.awardRef || "").trim())) return "Record the result date and the award / LOI reference";
  if (next === "unsuccessful" && !t.resultOn) return "Record the result date";
  return null;
}

const daysUntil = (iso, now = new Date()) => (iso ? Math.ceil((new Date(iso).getTime() - now.getTime()) / 86_400_000) : null);

// What a viewer may see. Amounts and financial evidence need finance rights.
function presentTender(t, { finance }) {
  const out = { ...t };
  if (!finance) {
    for (const k of ["estimatedValue", "quotedAmount", "bidSecurityAmount"]) out[k] = null;
    out.financeHidden = true;
  }
  return out;
}
function presentItem(i, { finance }) {
  if (finance || !i.financial) return i;
  return { ...i, evidence: "", remarks: "", restricted: true };
}

module.exports = {
  TYPES, STATUSES, CLOSED, NEEDS_REASON, DOC_CATEGORIES, FINANCIAL_DOC_CATEGORIES, PROJECT_TYPE,
  preparationProgress, winRate, statusError, daysUntil, presentTender, presentItem,
};
