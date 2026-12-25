// Reminder settings, like calendar notifications.
import { useState } from "react";
import { Bell, Plus, X } from "lucide-react";
import { formatTimeLabel } from "../../lib/format.js";
import { dayAndDate } from "../../lib/dates.js";

/* ------------------------------------------------------------------ */
/* Reminders — set like Google Calendar's event notifications            */
/* ------------------------------------------------------------------ */
const REMINDER_UNITS = [
  { id: "minutes", label: "minutes", minutes: 1 },
  { id: "hours", label: "hours", minutes: 60 },
  { id: "days", label: "days", minutes: 1440 },
  { id: "weeks", label: "weeks", minutes: 10080 },
];

const MAX_REMINDERS = 5;

const MAX_REMINDER_MINUTES = 4 * 10080;

// Office time is Bhutan (UTC+6, no daylight saving) — the same zone the
// server fires reminders in, so the preview shows what will really happen.
const OFFICE_UTC_OFFSET_MIN = 6 * 60;

const ALL_DAY_REMINDER_TIME = "09:00";

// minutesBefore → the largest whole unit, as a person would say it.
export const reminderToRow = (r, i) => {
  const unit = [...REMINDER_UNITS].reverse().find((u) => r.minutesBefore % u.minutes === 0 && r.minutesBefore >= u.minutes) || REMINDER_UNITS[0];
  return { key: r.id || `r${i}-${r.minutesBefore}-${r.method}`, method: r.method || "notification", amount: String(r.minutesBefore / unit.minutes), unit: unit.id };
};

const rowToMinutes = (row) => {
  const unit = REMINDER_UNITS.find((u) => u.id === row.unit) || REMINDER_UNITS[0];
  const n = Number(row.amount);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * unit.minutes) : NaN;
};

// What the server receives. Rows that are blank or out of range are left out
// and flagged in the editor rather than silently saved as something else.
export const rowsToReminders = (rows) =>
  (rows || [])
    .map((row) => ({ minutesBefore: rowToMinutes(row), method: row.method }))
    .filter((r) => Number.isInteger(r.minutesBefore) && r.minutesBefore >= 0 && r.minutesBefore <= MAX_REMINDER_MINUTES);

export const remindersKey = (list) => JSON.stringify((list || []).map((r) => `${r.minutesBefore}:${r.method}`).sort());

// When a reminder will go off, in office time: "Thu 22 Oct, 9:50 AM".
const reminderFiresAt = (due, dueTime, minutesBefore) => {
  if (!due || !Number.isFinite(minutesBefore)) return null;
  const [y, m, d] = due.split("-").map(Number);
  const [hh, mm] = (dueTime || ALL_DAY_REMINDER_TIME).split(":").map(Number);
  // Arithmetic on "office wall-clock as if UTC", then read the fields back.
  const at = new Date(Date.UTC(y, m - 1, d, hh, mm) - minutesBefore * 60000);
  const iso = `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}-${String(at.getUTCDate()).padStart(2, "0")}`;
  const clockStr = `${String(at.getUTCHours()).padStart(2, "0")}:${String(at.getUTCMinutes()).padStart(2, "0")}`;
  const nowOffice = Date.now() + OFFICE_UTC_OFFSET_MIN * 60000;
  return { label: `${dayAndDate(iso)}, ${formatTimeLabel(clockStr)}`, past: at.getTime() <= nowOffice };
};

export const RemindersField = ({ draft, setDraft, disabled }) => {
  const rows = draft.reminderRows;
  const loading = Boolean(draft.id) && rows === null;
  const hasDue = Boolean(draft.due);
  const inSeries = Boolean(draft.id) && Boolean(draft.recurrence || draft.recurrenceParentId);
  const changed = Boolean(draft.id) && rows && remindersKey(rowsToReminders(rows)) !== remindersKey(draft.originalReminders || []);
  const [permission, setPermission] = useState(typeof Notification !== "undefined" ? Notification.permission : "unsupported");

  const setRows = (next) => setDraft({ ...draft, reminderRows: next });
  const update = (key, patch) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => {
    // Google's defaults: 30 minutes before a timed event, the day before an
    // all-day one. Skip any already in the list so "Add" always adds.
    const taken = new Set(rowsToReminders(rows).map((r) => `${r.minutesBefore}:${r.method}`));
    const candidates = draft.dueTime ? [30, 10, 60, 1440, 0, 120] : [1440, 0, 2880, 10080];
    const minutes = candidates.find((m) => !taken.has(`${m}:notification`)) ?? 15;
    const row = reminderToRow({ minutesBefore: minutes, method: "notification" }, Date.now());
    setRows([...(rows || []), { ...row, key: `new-${Date.now()}` }]);
  };

  return (
    <div style={{ marginBottom: 16 }}>
      <label className="tfh-label" style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Bell size={11} /> Reminders
        <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(optional — sent to the assignees)</span>
      </label>

      {!hasDue ? (
        <div style={{ fontSize: 12, color: "var(--text-faint)" }}>Set a due date to add reminders.</div>
      ) : loading ? (
        <div style={{ fontSize: 12, color: "var(--text-faint)" }}>Loading reminders…</div>
      ) : (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {(rows || []).map((row) => {
              const minutes = rowToMinutes(row);
              const invalid = !Number.isInteger(minutes) || minutes < 0 || minutes > MAX_REMINDER_MINUTES;
              const fires = invalid ? null : reminderFiresAt(draft.due, draft.dueTime, minutes);
              return (
                <div key={row.key} className="tfh-reminder-row">
                  <select
                    className="tfh-input" disabled={disabled} value={row.method}
                    onChange={(e) => update(row.key, { method: e.target.value })}
                    aria-label="How to remind" style={{ width: 136, fontSize: 12.5 }}
                  >
                    <option value="notification">Notification</option>
                    <option value="email">Email</option>
                  </select>
                  <input
                    className="tfh-input" type="number" min="0" step="1" disabled={disabled}
                    value={row.amount} onChange={(e) => update(row.key, { amount: e.target.value })}
                    aria-label="How long before" style={{ width: 70, fontSize: 12.5, borderColor: invalid ? "var(--pri-high)" : undefined }}
                  />
                  <select
                    className="tfh-input" disabled={disabled} value={row.unit}
                    onChange={(e) => update(row.key, { unit: e.target.value })}
                    aria-label="Unit" style={{ width: 104, fontSize: 12.5 }}
                  >
                    {REMINDER_UNITS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                  </select>
                  <span style={{ fontSize: 12, color: "var(--text-dim)" }}>before</span>
                  <span
                    className="tfh-reminder-when"
                    style={{ color: invalid ? "var(--pri-high)" : fires?.past ? "var(--text-faint)" : "var(--text-dim)" }}
                  >
                    {invalid
                      ? "0 minutes to 4 weeks"
                      : fires && (fires.past ? `${fires.label} · already passed` : `→ ${fires.label}`)}
                  </span>
                  {!disabled && (
                    <button
                      type="button" className="tfh-btn tfh-btn-ghost" style={{ padding: 4, marginLeft: "auto" }}
                      onClick={() => setRows(rows.filter((r) => r.key !== row.key))} aria-label="Remove reminder" title="Remove"
                    >
                      <X size={13} color="var(--text-faint)" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {!disabled && (rows || []).length < MAX_REMINDERS && (
            <button type="button" className="tfh-btn tfh-btn-ghost" onClick={add} style={{ fontSize: 12, padding: "4px 8px", marginTop: 6 }}>
              <Plus size={12} /> Add reminder
            </button>
          )}

          {(rows || []).length > 0 && !draft.dueTime && (
            <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 6 }}>
              No start time set, so reminders count back from 9:00 AM on the due date.
            </div>
          )}

          {inSeries && changed && !disabled && (
            <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: "var(--text-dim)", marginTop: 8, cursor: "pointer" }}>
              <input
                type="checkbox" checked={!!draft.remindersForSeries}
                onChange={(e) => setDraft({ ...draft, remindersForSeries: e.target.checked })}
              />
              Apply to all upcoming repeats of this activity
            </label>
          )}

          {/* Desktop pop-ups are what make a reminder noticeable while you're
              in another window — offer them where they matter. */}
          {(rows || []).some((r) => r.method === "notification") && permission === "default" && (
            <button
              type="button"
              onClick={async () => setPermission(await Notification.requestPermission())}
              style={{ display: "block", background: "none", border: "none", padding: 0, marginTop: 8, fontSize: 11.5, color: "var(--accent)", cursor: "pointer" }}
            >
              Allow desktop pop-ups, so reminders show even when PM-Yang Khor is in the background
            </button>
          )}
          {(rows || []).some((r) => r.method === "notification") && permission === "denied" && (
            <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 8 }}>
              Desktop pop-ups are blocked in this browser, so reminders will appear in the bell only. Allow notifications for this site in the browser's settings to get pop-ups.
            </div>
          )}
        </>
      )}
    </div>
  );
};
