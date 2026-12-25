// The 'does this repeat?' control.
import { Check, Repeat, X } from "lucide-react";
import { describeRecurrence, presetOf, REPEAT_PRESETS, WEEKDAY_LABELS, WEEKDAYS_ONLY } from "../../lib/recurrence.js";
import { DateField } from "../DateField.jsx";

export const RecurrenceField = ({ value, due, disabled, isOccurrence, stopRequested, onChange, onStopSeries }) => {
  const preset = presetOf(value);
  const dueWeekday = due ? new Date(`${due}T12:00:00`).getDay() : new Date().getDay();

  if (isOccurrence) {
    return (
      <div style={{ background: "var(--raised)", padding: "11px 12px", borderRadius: 10, marginBottom: 14, display: "flex", flexDirection: "column", gap: 9 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-dim)" }}>
          <Repeat size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
          <span>Part of a repeating activity. Deleting this one removes just this date — it won't come back.</span>
        </div>
        {!disabled && (
          stopRequested ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5, color: "var(--pri-high)", fontWeight: 600 }}>
              <Check size={13} /> Will stop repeating when you save
              <button type="button" onClick={() => onStopSeries(false)} className="tfh-btn tfh-btn-ghost" style={{ fontSize: 11, padding: "2px 8px" }}>Undo</button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onStopSeries(true)}
              className="tfh-btn tfh-btn-danger"
              style={{ fontSize: 11.5, padding: "4px 10px", alignSelf: "flex-start" }}
              title="Stops all future occurrences of this activity"
            >
              <X size={12} /> Stop repeating
            </button>
          )
        )}
      </div>
    );
  }

  const applyPreset = (id) => {
    if (id === "none") return onChange(null);
    const until = value?.until || null;
    if (id === "daily") return onChange({ freq: "daily", interval: 1, byWeekday: null, until });
    if (id === "monthly") return onChange({ freq: "monthly", interval: 1, byWeekday: null, until });
    if (id === "weekdays") return onChange({ freq: "weekly", interval: 1, byWeekday: WEEKDAYS_ONLY, until });
    return onChange({ freq: "weekly", interval: value?.interval || 1, byWeekday: value?.byWeekday?.length ? value.byWeekday : [dueWeekday], until });
  };

  const toggleWeekday = (day) => {
    const current = value?.byWeekday || [];
    const next = current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort((a, b) => a - b);
    if (next.length === 0) return; // a weekly rule with no day would never fire
    onChange({ ...value, byWeekday: next });
  };

  return (
    <div style={{ marginBottom: 14 }}>
      <label className="tfh-label" htmlFor="tfh-repeat">
        Repeat <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(for activities that happen on a schedule)</span>
      </label>
      <select
        id="tfh-repeat" className="tfh-input" disabled={disabled} value={preset}
        onChange={(e) => applyPreset(e.target.value)}
        style={{ opacity: disabled ? 0.7 : 1 }}
      >
        {REPEAT_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>

      {value && (
        <div className="tfh-expand-in" style={{ marginTop: 10, padding: 12, borderRadius: 10, background: "var(--raised)", display: "flex", flexDirection: "column", gap: 10 }}>
          {preset === "weekly" && (
            <div>
              <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 6 }}>On these days</div>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {WEEKDAY_LABELS.map((label, day) => {
                  const on = (value.byWeekday || []).includes(day);
                  return (
                    <button
                      key={day} type="button" disabled={disabled} onClick={() => toggleWeekday(day)}
                      className="tfh-btn"
                      style={{ fontSize: 11, padding: "4px 9px", background: on ? "var(--accent-soft)" : "transparent", color: on ? "var(--accent)" : "var(--text-dim)", borderColor: on ? "var(--accent)" : "var(--line)" }}
                      aria-pressed={on}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {preset !== "weekdays" && (
              <div>
                <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 4 }}>
                  Every {value.freq === "daily" ? "n days" : value.freq === "weekly" ? "n weeks" : "n months"}
                </div>
                <input
                  type="number" min={1} max={52} className="tfh-input" disabled={disabled}
                  value={value.interval || 1}
                  onChange={(e) => onChange({ ...value, interval: Math.min(52, Math.max(1, parseInt(e.target.value, 10) || 1)) })}
                  style={{ fontSize: 12 }}
                />
              </div>
            )}
            <div>
              <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 4 }}>Ends on (optional)</div>
              <DateField
                disabled={disabled} min={due || undefined}
                value={value.until || ""}
                onChange={(v) => onChange({ ...value, until: v || null })}
                ariaLabel="Repeat end date"
              />
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--accent)" }}>
            <Repeat size={12} /> {describeRecurrence(value)}
            {!due && <span style={{ color: "var(--pri-high)" }}>— pick a due date first</span>}
          </div>
        </div>
      )}
    </div>
  );
};
