// Tender vocabulary (BRD v2.2 §7). Mirrors backend/src/tenders/rules.js.

export const TENDER_TYPES = {
  development: "Development", enhancement: "Enhancement", amc: "AMC", consultancy: "Consultancy", supply: "Supply", other: "Other",
};

// Pipeline order, then the exception outcomes (§7.2).
export const TENDER_STATUS = {
  identified: { label: "Identified", color: "var(--text-dim)" },
  eligibility: { label: "Eligibility assessment", color: "var(--text-dim)" },
  bid_decision: { label: "Bid decision", color: "var(--pri-medium)" },
  in_preparation: { label: "In preparation", color: "var(--accent)" },
  internal_review: { label: "Internal review", color: "var(--accent)" },
  ready: { label: "Ready for submission", color: "var(--accent)" },
  submitted: { label: "Submitted", color: "var(--success)" },
  under_evaluation: { label: "Under evaluation", color: "var(--success)" },
  awarded: { label: "Awarded", color: "var(--success)" },
  unsuccessful: { label: "Unsuccessful", color: "var(--pri-high)" },
  no_bid: { label: "No-bid", color: "var(--text-faint)" },
  withdrawn: { label: "Withdrawn", color: "var(--text-faint)" },
  cancelled: { label: "Cancelled", color: "var(--text-faint)" },
  deadline_missed: { label: "Deadline missed", color: "var(--pri-high)" },
};
export const TENDER_CLOSED = new Set(["awarded", "unsuccessful", "no_bid", "withdrawn", "cancelled", "deadline_missed"]);
export const NEEDS_REASON = new Set(["unsuccessful", "no_bid", "withdrawn", "cancelled", "deadline_missed"]);
export const AFTER_SUBMISSION = new Set(["submitted", "under_evaluation", "awarded", "unsuccessful"]);

export const ITEM_STATUS = {
  todo: { label: "To do", color: "var(--text-dim)" },
  in_progress: { label: "In progress", color: "var(--accent)" },
  blocked: { label: "Blocked", color: "var(--pri-high)" },
  done: { label: "Done", color: "var(--success)" },
};

export const DOC_CATEGORIES = {
  tor_rfp: "ToR / RFP", amendment: "Amendment", eligibility: "Eligibility", certificate: "Company certificate", cv: "CV",
  experience: "Experience evidence", technical_proposal: "Technical proposal", financial_proposal: "Financial proposal",
  bid_security: "Bid security", submission_receipt: "Submission receipt", other: "Other",
};
export const FINANCIAL_DOC_CATEGORIES = new Set(["financial_proposal", "bid_security"]);

export const BID_SECURITY_STATUS = { not_required: "Not required", pending: "Pending", submitted: "Submitted", returned: "Returned", forfeited: "Forfeited" };

// "3 days left" / "closes today" / "closed 2 days ago".
export const countdown = (days) => {
  if (days === null || days === undefined) return "";
  if (days > 1) return `${days} days left`;
  if (days === 1) return "1 day left";
  if (days === 0) return "Closes today";
  return `Closed ${-days} day${days === -1 ? "" : "s"} ago`;
};
