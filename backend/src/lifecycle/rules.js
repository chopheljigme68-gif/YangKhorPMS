// Delivery lifecycle rules (BRD v2.2 §8): UAT, warranty and AMC. Pure
// functions. Date-based statuses come from CONFIRMED dates only; planned
// dates are for planning and never activate anything.

const EXPIRING_SOON_DAYS = Number(process.env.LIFECYCLE_EXPIRING_SOON_DAYS) || 30;

const UAT_STATUSES = ["not_scheduled", "scheduled", "in_progress", "findings_pending", "retest_in_progress",
  "awaiting_signoff", "signed_off", "deferred", "not_applicable"];
const UAT_DONE = new Set(["signed_off", "deferred", "not_applicable"]);
const FINDING_SEVERITIES = ["critical", "high", "medium", "low"];
const RETEST = ["open", "fixed", "retest_passed", "retest_failed", "deferred"];
const FINDING_OPEN = new Set(["open", "fixed", "retest_failed"]);
const TRIGGERS = ["go_live", "acceptance", "delivery", "other"];
const AMC_APPROVAL = ["not_initiated", "proposal_pending", "awaiting_approval", "approved", "not_renewed"];

const dayDiff = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

// UAT execution progress (§8.1): executed / planned; null = N/A.
const uatProgress = (c) => (c.casesPlanned > 0 ? Math.round((Math.min(c.casesExecuted, c.casesPlanned) / c.casesPlanned) * 100) : null);
const uatOverdue = (c, today) => !UAT_DONE.has(c.status) && Boolean(c.plannedEnd) && c.plannedEnd < today;

// Checks a UAT cycle as it will be saved. Error message or null.
function uatError(c) {
  if (!UAT_STATUSES.includes(c.status)) return "Unknown UAT status";
  if (["deferred", "not_applicable"].includes(c.status) && !String(c.statusReason || "").trim()) return "Give the reason this cycle is deferred or not applicable";
  if (c.casesExecuted > c.casesPlanned && c.casesPlanned > 0) return "Executed cases can't exceed planned cases";
  if (c.casesPassed + c.casesFailed > c.casesExecuted) return "Passed plus failed can't exceed executed cases";
  // A finished test is not client acceptance (§8.1): sign-off needs evidence.
  if (c.status === "signed_off" && (!c.signoffDate || !String(c.signoffBy || "").trim() || !String(c.signoffEvidence || "").trim())) {
    return "Record the sign-off date, the client's signatory and the sign-off document";
  }
  return null;
}

// Project-level UAT summary: signed off only when every applicable
// mandatory cycle has documented sign-off.
function uatSummary(cycles, today) {
  const mandatory = cycles.filter((c) => c.mandatory && c.status !== "not_applicable");
  const signed = mandatory.filter((c) => c.status === "signed_off");
  const pending = mandatory.filter((c) => c.status !== "signed_off" && c.status !== "deferred");
  const order = (s) => UAT_STATUSES.indexOf(s);
  let status;
  if (!cycles.length) status = "not_scheduled";
  else if (!mandatory.length) status = "not_applicable";
  else if (signed.length === mandatory.length) status = "signed_off";
  else status = pending.sort((a, b) => order(a.status) - order(b.status))[0]?.status || "deferred";
  const next = pending.filter((c) => c.plannedEnd).sort((a, b) => a.plannedEnd.localeCompare(b.plannedEnd))[0];
  return {
    status, cycles: cycles.length, mandatory: mandatory.length, signedOff: signed.length,
    incompleteMandatory: mandatory.length - signed.length,
    overdue: cycles.filter((c) => uatOverdue(c, today)).length,
    targetEnd: next?.plannedEnd || null, actualEnd: next?.actualEnd || null,
    signoffDate: status === "signed_off" ? signed.map((c) => c.signoffDate).sort().pop() : null,
    awaitingSignoff: cycles.filter((c) => c.status === "awaiting_signoff").length,
  };
}

// Warranty (§8.2). Missing confirmed start stays pending.
function warrantyStatus(w, today, soon = EXPIRING_SOON_DAYS) {
  if (!w.applicable) return { status: "not_applicable", daysRemaining: null };
  if (!w.confirmedStart) return { status: "pending_commencement", daysRemaining: null };
  if (w.confirmedStart > today) return { status: "upcoming", daysRemaining: w.confirmedEnd ? dayDiff(today, w.confirmedEnd) : null };
  if (!w.confirmedEnd) return { status: "active", daysRemaining: null };
  const days = dayDiff(today, w.confirmedEnd);
  if (days < 0) return { status: "expired", daysRemaining: days };
  return { status: days <= soon ? "expiring_soon" : "active", daysRemaining: days };
}

// AMC term (§8.3). Approval and coverage are separate: an approved term
// without confirmed dates is upcoming, never active; nothing activates on
// warranty expiry. `renewedBy`: a later term that continues this one.
function amcStatus(a, today, { renewedBy = false } = {}, soon = EXPIRING_SOON_DAYS) {
  if (!a.applicable) return { status: "not_applicable", daysRemaining: null };
  if (!a.confirmedStart) {
    if (a.approvalStatus === "approved") return { status: "upcoming", daysRemaining: null };
    return { status: a.approvalStatus, daysRemaining: null }; // not_initiated / proposal_pending / awaiting_approval / not_renewed
  }
  if (a.confirmedStart > today) return { status: "upcoming", daysRemaining: a.confirmedEnd ? dayDiff(today, a.confirmedEnd) : null };
  if (!a.confirmedEnd) return { status: "active", daysRemaining: null };
  const days = dayDiff(today, a.confirmedEnd);
  if (days < 0) return { status: renewedBy ? "renewed" : a.approvalStatus === "not_renewed" ? "not_renewed" : "expired", daysRemaining: days };
  return { status: days <= soon ? "expiring_soon" : "active", daysRemaining: days };
}

// Gaps or overlaps between warranty and AMC cover, flagged for review only
// (the contract decides; §8.4).
function coverageFlags(warranties, amcTerms) {
  const flags = [];
  const wEnd = warranties.filter((w) => w.applicable && w.confirmedEnd).map((w) => w.confirmedEnd).sort().pop();
  const aStart = amcTerms.filter((a) => a.applicable && a.confirmedStart).map((a) => a.confirmedStart).sort()[0];
  if (wEnd && aStart) {
    const gap = dayDiff(wEnd, aStart);
    if (gap > 1) flags.push({ kind: "gap", days: gap - 1, message: `${gap - 1} day gap between warranty end (${wEnd}) and AMC start (${aStart})` });
    if (gap < 1) flags.push({ kind: "overlap", days: 1 - gap, message: `Warranty and AMC overlap by ${1 - gap} day(s)` });
  }
  return flags;
}

// The warranty end, as a planning suggestion for the AMC start (never applied).
const suggestedAmcStart = (warranties) => {
  const end = warranties.filter((w) => w.applicable && w.confirmedEnd).map((w) => w.confirmedEnd).sort().pop();
  if (!end) return null;
  const d = new Date(`${end}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

module.exports = {
  EXPIRING_SOON_DAYS, UAT_STATUSES, UAT_DONE, FINDING_SEVERITIES, RETEST, FINDING_OPEN, TRIGGERS, AMC_APPROVAL,
  dayDiff, uatProgress, uatOverdue, uatError, uatSummary, warrantyStatus, amcStatus, coverageFlags, suggestedAmcStart,
};
