// Done / pending marker for logged activities.
import { CheckCircle2, Clock } from "lucide-react";

/* ------------------------------------------------------------------ */
/* Logged-activity status — complete or pending                         */
/* ------------------------------------------------------------------ */
const ACTIVITY_STATUS = {
  done: { label: "Complete", color: "var(--stage-done)", icon: CheckCircle2 },
  pending: { label: "Pending", color: "var(--pri-medium)", icon: Clock },
};

export const ActivityStatusChip = ({ status, size = 9.5 }) => {
  const meta = ACTIVITY_STATUS[status];
  if (!meta) return null;
  const Icon = meta.icon;
  return (
    <span className="tfh-chip" style={{ fontSize: size, background: "var(--raised)", color: meta.color }}>
      <Icon size={size + 1} /> {meta.label}
    </span>
  );
};

export const ActivityStatusPicker = ({ status, disabled, busy, onChange, compact }) => (
  <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
    {Object.entries(ACTIVITY_STATUS).map(([key, meta]) => {
      const active = status === key;
      const Icon = meta.icon;
      return (
        <button
          key={key} type="button" disabled={disabled || busy}
          onClick={() => onChange(active ? null : key)}
          className="tfh-btn"
          aria-pressed={active}
          title={disabled ? "Only the person who logged this can mark it" : active ? `Clear "${meta.label}"` : `Mark as ${meta.label}`}
          style={{
            fontSize: compact ? 10.5 : 11.5,
            padding: compact ? "2px 7px" : "4px 9px",
            gap: 5,
            background: active ? "var(--raised)" : "transparent",
            borderColor: active ? meta.color : "var(--line)",
            color: active ? meta.color : "var(--text-dim)",
            fontWeight: active ? 600 : 500,
            opacity: disabled ? 0.55 : 1,
          }}
        >
          <Icon size={compact ? 10 : 12} /> {meta.label}
        </button>
      );
    })}
  </div>
);
