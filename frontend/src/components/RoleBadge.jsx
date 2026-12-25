// A member's role, as a badge.
import { ROLE_META, roleLabel } from "../roles.js";

/* ------------------------------------------------------------------ */
/* Team view                                                             */
/* ------------------------------------------------------------------ */
const ROLE_BADGE_STYLE = {
  executive: { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "var(--accent)40" },
  admin: { background: "var(--stage-done)22", color: "var(--stage-done)", borderColor: "var(--stage-done)40" },
  pm: { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "var(--accent)40" },
  ba: { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "var(--accent)40" },
  accounts: { background: "var(--raised)", color: "var(--text)", borderColor: "var(--line)" },
  member: { background: "var(--raised)", color: "var(--text-dim)", borderColor: "var(--line)" },
};

export const RoleBadge = ({ role }) => {
  const Icon = ROLE_META[role]?.icon;
  return (
    <span className="tfh-chip" style={ROLE_BADGE_STYLE[role] || ROLE_BADGE_STYLE.member} title={ROLE_META[role]?.hint}>
      {Icon && <Icon size={11} />}{roleLabel(role)}
    </span>
  );
};
