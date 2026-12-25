// Meetings: form, row and live updates.
import { useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { getSocket } from "../socket.js";
import { formatTimeLabel, memberById } from "../lib/format.js";
import { localDateStr } from "../lib/dates.js";
import { DateField } from "./DateField.jsx";
import { Avatar } from "./common.jsx";

/* ------------------------------------------------------------------ */
/* Calendar view                                                         */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Meetings — shared by the Activity Log and the calendar               */
/* ------------------------------------------------------------------ */
const timeRange = (m) => (m.end ? `${formatTimeLabel(m.start)} – ${formatTimeLabel(m.end)}` : formatTimeLabel(m.start));

const toMinutes = (hhmm) => { const [h, mm] = hhmm.split(":").map(Number); return h * 60 + mm; };

// Two meetings overlap when one starts before the other ends (a meeting
// without an end time counts as 30 minutes).
const meetingsOverlap = (a, b) => {
  const aEnd = a.end ? toMinutes(a.end) : toMinutes(a.start) + 30;
  const bEnd = b.end ? toMinutes(b.end) : toMinutes(b.start) + 30;
  return toMinutes(a.start) < bEnd && toMinutes(b.start) < aEnd;
};

export const shiftDate = (iso, days) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + days); return localDateStr(d); };

export const weekStartOf = (iso) => { const d = new Date(`${iso}T00:00:00`); return shiftDate(iso, -((d.getDay() + 6) % 7)); };

// Monday
export const longDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

export const emptyMeeting = (date) => ({ id: null, title: "", date, start: "09:00", end: "10:00", location: "", projectId: "", attendeeIds: [], notes: "" });

export const MeetingForm = ({ initial, users, projects, currentUserId, sameDay, onSave, onCancel }) => {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const people = users.filter((u) => u.id !== currentUserId);
  const clash = draft.start ? sameDay.find((m) => m.id !== draft.id && meetingsOverlap(m, { start: draft.start, end: draft.end || null })) : null;
  const toggleAttendee = (id) => setDraft((d) => ({ ...d, attendeeIds: d.attendeeIds.includes(id) ? d.attendeeIds.filter((x) => x !== id) : [...d.attendeeIds, id] }));
  const badTime = draft.end && draft.start && draft.end <= draft.start;

  const submit = async (e) => {
    e.preventDefault();
    if (!draft.title.trim() || !draft.start || badTime) return;
    setSaving(true); setError("");
    try {
      await onSave({ ...draft, title: draft.title.trim(), end: draft.end || null, projectId: draft.projectId || null });
    } catch (err) {
      setError(err.message || "Couldn't save the meeting.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="pmy-meeting-form" aria-label={draft.id ? "Edit meeting" : "New meeting"}>
      <input autoFocus className="tfh-input" placeholder="Meeting title, e.g. Sprint review with DAMC" value={draft.title} onChange={set("title")} maxLength={200} aria-label="Meeting title" />
      <div className="pmy-meeting-form-row">
        <label>Date<DateField value={draft.date} onChange={(v) => setDraft((d) => ({ ...d, date: v }))} ariaLabel="Meeting date" /></label>
        <label>Starts<input type="time" className="tfh-input" value={draft.start} onChange={set("start")} required aria-label="Start time" /></label>
        <label>Ends<input type="time" className="tfh-input" value={draft.end || ""} min={draft.start || undefined} onChange={set("end")} aria-label="End time" /></label>
      </div>
      <div className="pmy-meeting-form-row">
        <label>Where<input className="tfh-input" placeholder="Room, Zoom link or office" value={draft.location} onChange={set("location")} maxLength={200} aria-label="Location" /></label>
        <label>Project
          <select className="tfh-input" value={draft.projectId || ""} onChange={set("projectId")} aria-label="Project">
            <option value="">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <div>
        <div className="pmy-meeting-form-label">With <span>(they'll see it on their calendar)</span></div>
        <div className="pmy-attendee-picker" role="group" aria-label="Attendees">
          {people.map((u) => {
            const on = draft.attendeeIds.includes(u.id);
            return (
              <button type="button" key={u.id} className={`pmy-attendee ${on ? "on" : ""}`} aria-pressed={on} onClick={() => toggleAttendee(u.id)}>
                <Avatar member={u} size={18} /> {u.name.split(" ")[0]}
              </button>
            );
          })}
        </div>
      </div>
      <textarea className="tfh-input" rows={2} placeholder="Agenda or notes (optional)" value={draft.notes} onChange={set("notes")} maxLength={4000} aria-label="Notes" />
      {badTime && <div className="pmy-form-warn">The meeting has to end after it starts.</div>}
      {!badTime && clash && <div className="pmy-form-warn soft">Overlaps with "{clash.title}" ({timeRange(clash)}).</div>}
      {error && <div className="pmy-form-warn">{error}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" className="tfh-btn tfh-btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="tfh-btn tfh-btn-accent" disabled={saving || !draft.title.trim() || !draft.start || badTime}>{saving ? "Saving…" : draft.id ? "Save meeting" : "Add meeting"}</button>
      </div>
    </form>
  );
};

export const MeetingRow = ({ meeting, users, currentUserId, canEdit, showOwner, onEdit, onDelete, compact = false }) => {
  const [open, setOpen] = useState(false);
  const owner = memberById(users, meeting.userId);
  const people = [meeting.userId, ...meeting.attendeeIds].map((id) => memberById(users, id)).filter(Boolean);
  const actions = canEdit(meeting) && (onEdit || onDelete);
  return (
    <div className={`pmy-meeting ${compact ? "compact" : ""}`}>
      <button type="button" className={`pmy-meeting-main ${actions ? "has-actions" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="pmy-meeting-time tfh-mono">{timeRange(meeting)}</span>
        <span className="pmy-meeting-title">{meeting.title}</span>
        <span className="pmy-meeting-meta">
          {meeting.location && <span>{meeting.location}</span>}
          {meeting.projectName && <span className="pmy-meeting-project">{meeting.projectName}</span>}
          {(showOwner || meeting.userId !== currentUserId) && owner && <span>{meeting.userId === currentUserId ? "Yours" : `Added by ${owner.name.split(" ")[0]}`}</span>}
        </span>
        <span className="pmy-meeting-people">{people.slice(0, 5).map((u) => <Avatar key={u.id} member={u} size={20} />)}{people.length > 5 && <span className="pmy-more">+{people.length - 5}</span>}</span>
      </button>
      {open && (
        <div className="pmy-meeting-detail">
          <div><strong>With:</strong> {people.map((u) => u.name).join(", ")}</div>
          {meeting.notes && <div style={{ whiteSpace: "pre-wrap" }}>{meeting.notes}</div>}
        </div>
      )}
      {actions && (
        <div className="pmy-meeting-actions">
          {onEdit && <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => onEdit(meeting)} aria-label={`Edit ${meeting.title}`}><Pencil size={13} /></button>}
          {onDelete && <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => onDelete(meeting)} aria-label={`Delete ${meeting.title}`}><Trash2 size={13} /></button>}
        </div>
      )}
    </div>
  );
};

// Reloads `load` whenever anyone changes a meeting.
export const useMeetingsLive = (load) => {
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    socket.on("meetings:changed", load);
    return () => socket.off("meetings:changed", load);
  }, [load]);
};
