// Delivery lifecycle vocabulary (BRD v2.2 §8). Mirrors backend/src/lifecycle/rules.js.

export const UAT_STATUS = {
  not_scheduled: { label: "Not scheduled", color: "var(--text-faint)" },
  scheduled: { label: "Scheduled", color: "var(--text-dim)" },
  in_progress: { label: "In progress", color: "var(--accent)" },
  findings_pending: { label: "Findings pending", color: "var(--pri-medium)" },
  retest_in_progress: { label: "Retest in progress", color: "var(--accent)" },
  awaiting_signoff: { label: "Awaiting client sign-off", color: "var(--pri-medium)" },
  signed_off: { label: "Signed off", color: "var(--success)" },
  deferred: { label: "Deferred", color: "var(--text-faint)" },
  not_applicable: { label: "Not applicable", color: "var(--text-faint)" },
};
export const WARRANTY_STATUS = {
  not_applicable: { label: "Not applicable", color: "var(--text-faint)" },
  pending_commencement: { label: "Pending commencement", color: "var(--pri-medium)" },
  upcoming: { label: "Upcoming", color: "var(--text-dim)" },
  active: { label: "Active", color: "var(--success)" },
  expiring_soon: { label: "Expiring soon", color: "var(--pri-medium)" },
  expired: { label: "Expired", color: "var(--pri-high)" },
};
export const AMC_STATUS = {
  not_applicable: { label: "Not applicable", color: "var(--text-faint)" },
  not_initiated: { label: "Not initiated", color: "var(--text-faint)" },
  proposal_pending: { label: "Proposal / renewal pending", color: "var(--pri-medium)" },
  awaiting_approval: { label: "Awaiting approval / signature", color: "var(--pri-medium)" },
  upcoming: { label: "Upcoming", color: "var(--text-dim)" },
  active: { label: "Active", color: "var(--success)" },
  expiring_soon: { label: "Expiring soon", color: "var(--pri-medium)" },
  expired: { label: "Expired", color: "var(--pri-high)" },
  renewed: { label: "Renewed", color: "var(--success)" },
  not_renewed: { label: "Not renewed", color: "var(--text-faint)" },
};
export const AMC_APPROVAL = {
  not_initiated: "Not initiated", proposal_pending: "Proposal / renewal pending", awaiting_approval: "Awaiting approval / signature",
  approved: "Approved", not_renewed: "Not renewed",
};
export const SEVERITY = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
export const RETEST = { open: "Open", fixed: "Fixed, awaiting retest", retest_passed: "Retest passed", retest_failed: "Retest failed", deferred: "Deferred" };
export const TRIGGERS = { go_live: "Go-live", acceptance: "Acceptance", delivery: "Delivery", other: "Other" };

// "18 days left" / "Ended 3 days ago".
export const daysLabel = (days) => {
  if (days === null || days === undefined) return "";
  if (days > 1) return `${days} days left`;
  if (days === 1) return "1 day left";
  if (days === 0) return "Ends today";
  return `Ended ${-days} day${days === -1 ? "" : "s"} ago`;
};
