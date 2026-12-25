// dd/mm/yyyy date input and the reminder tag.
import { useEffect, useRef, useState } from "react";
import { CalendarDays, X } from "lucide-react";
import { displayToIso, isoToDisplay } from "../lib/dates.js";

export const ReminderTag = ({ from, pending = false, onClear, style }) => {
  if (!from) return null;
  return (
    <span
      className={`tfh-reminder-tag ${pending ? "pending" : ""}`}
      style={style}
      title={pending ? `Saving will mark this as a reminder — it was first due ${isoToDisplay(from)}` : `First due ${isoToDisplay(from)}, then given again as a reminder`}
    >
      (Reminder from {isoToDisplay(from)})
      {onClear && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onClear(); }} aria-label="Remove reminder label" title="Remove reminder label">
          <X size={10} />
        </button>
      )}
    </span>
  );
};

export const DateField = ({ value, onChange, disabled, id, min, max, ariaLabel, style }) => {
  const [text, setText] = useState(() => isoToDisplay(value));
  const [invalid, setInvalid] = useState(false);
  const pickerRef = useRef(null);

  // Follow the value when it changes from outside (a form reset, a different
  // task opened into the same dialog) without fighting what's being typed.
  useEffect(() => { setText(isoToDisplay(value)); setInvalid(false); }, [value]);

  const commit = (raw) => {
    const trimmed = (raw || "").trim();
    if (!trimmed) { setInvalid(false); onChange(""); return; }
    const iso = displayToIso(trimmed);
    if (iso) { setInvalid(false); onChange(iso); setText(isoToDisplay(iso)); }
    else setInvalid(true);
  };

  const openPicker = () => {
    const el = pickerRef.current;
    if (!el) return;
    // showPicker() is the supported way in current Chrome/Edge/Firefox;
    // .click() is the fallback for browsers that don't have it yet.
    if (typeof el.showPicker === "function") { try { el.showPicker(); return; } catch { /* fall through */ } }
    el.click();
  };

  return (
    <div style={{ position: "relative", ...style }}>
      <input
        id={id}
        className="tfh-input"
        inputMode="numeric"
        placeholder="dd/mm/yyyy"
        aria-label={ariaLabel || "Date (day/month/year)"}
        disabled={disabled}
        value={text}
        onChange={(e) => { setText(e.target.value); setInvalid(false); }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(e.currentTarget.value); } }}
        style={{ paddingRight: 34, opacity: disabled ? 0.7 : 1, borderColor: invalid ? "var(--pri-high)" : undefined }}
      />
      <button
        type="button" disabled={disabled} onClick={openPicker}
        aria-label="Open calendar"
        style={{ position: "absolute", right: 4, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", padding: 5, display: "flex", cursor: disabled ? "default" : "pointer" }}
      >
        <CalendarDays size={14} color="var(--text-faint)" />
      </button>
      {/* The real date input: it drives the calendar/wheel but never renders
          a value, so the browser's locale format is never on screen. */}
      <input
        ref={pickerRef} type="date" tabIndex={-1} aria-hidden="true" disabled={disabled}
        value={value || ""} min={min} max={max}
        onChange={(e) => onChange(e.target.value)}
        style={{ position: "absolute", right: 8, bottom: 0, width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
      />
      {invalid && <div style={{ fontSize: 11, color: "var(--pri-high)", marginTop: 4 }}>Use dd/mm/yyyy</div>}
    </div>
  );
};
