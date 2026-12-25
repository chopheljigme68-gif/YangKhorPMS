// Payment status and project health pills.
import { HEALTH } from "../lib/constants.js";

export const PAYMENT_STATUS = {
  scheduled: { label: "Scheduled", color: "var(--text-dim)" },
  invoiced: { label: "Invoiced", color: "var(--accent)" },
  partially_paid: { label: "Partially Paid", color: "var(--pri-medium)" },
  paid: { label: "Paid", color: "var(--success)" },
};

export const PaymentStatus = ({ m }) => (
  <span style={{ display: "inline-flex", gap: 5, flexWrap: "wrap" }}>
    <span className="pmy-pill" style={{ color: PAYMENT_STATUS[m.status]?.color }}><i />{PAYMENT_STATUS[m.status]?.label || m.status}</span>
    {m.overdue && <span className="pmy-pill" style={{ color: "var(--pri-high)" }}>Overdue</span>}
  </span>
);

export const HealthPill = ({ health }) => (
  <span className="pmy-pill" style={{ color: HEALTH[health]?.color || "var(--text-faint)" }}><i />{HEALTH[health]?.label || health}</span>
);
