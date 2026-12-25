// Activity Log: meetings and work done per day.
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, ChevronLeft, ChevronRight, CircleCheck, Clock, NotebookPen, Plus, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { formatTimeLabel } from "../lib/format.js";
import { localDateStr } from "../lib/dates.js";
import {
  emptyMeeting, longDate, MeetingForm, MeetingRow, shiftDate, useMeetingsLive, weekStartOf,
} from "../components/meetings.jsx";

/* ------------------------------------------------------------------ */
/* Activity Log — each member's meetings and what they did, per day     */
/* (everyone but the CEO/CTO)                                           */
/* ------------------------------------------------------------------ */
export const ActivityLogView = ({ workspaceId, users, projects, currentUser, isAdmin }) => {
  const [day, setDay] = useState(() => localDateStr());
  const weekStart = weekStartOf(day);
  const weekEnd = shiftDate(weekStart, 6);
  const [meetings, setMeetings] = useState([]);
  const [logs, setLogs] = useState({}); // date -> content blocks
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState(null); // meeting draft, or null
  const [saveState, setSaveState] = useState("idle"); // idle | saving | saved | error
  const [saveError, setSaveError] = useState("");
  const [newText, setNewText] = useState("");
  const [newTime, setNewTime] = useState("");
  const [newProject, setNewProject] = useState("");
  const [editIdx, setEditIdx] = useState(null);
  const [editText, setEditText] = useState("");
  const today = localDateStr();
  const me = currentUser?.id;

  const load = useCallback(async () => {
    try {
      const [m, l] = await Promise.all([api.listMeetings(workspaceId, weekStart, weekEnd, true), api.getMyActivityLogs(workspaceId, weekStart, weekEnd)]);
      setMeetings(m.meetings);
      // A day with a save still on its way keeps what's on screen.
      setLogs((prev) => {
        const next = Object.fromEntries(l.logs.map((x) => [x.entryDate, Array.isArray(x.content) ? x.content : []]));
        for (const date of pendingSave.current.keys()) next[date] = prev[date];
        return next;
      });
      setLoadError("");
    } catch (err) {
      setLoadError(err.message || "Couldn't load your log.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, weekStart, weekEnd]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  useMeetingsLive(load);

  // Saves go one at a time; each sends the day's latest content, so quick
  // edits collapse into one request and never land out of order.
  const pendingSave = useRef(new Map());
  const saveChain = useRef(Promise.resolve());
  const persist = (date, content) => {
    setLogs((prev) => ({ ...prev, [date]: content }));
    pendingSave.current.set(date, content);
    setSaveState("saving");
    saveChain.current = saveChain.current.then(async () => {
      if (!pendingSave.current.has(date)) return;
      const latest = pendingSave.current.get(date);
      try {
        await api.saveActivityLog(workspaceId, date, latest);
        if (pendingSave.current.get(date) === latest) pendingSave.current.delete(date);
        if (!pendingSave.current.size) setSaveState("saved");
      } catch (err) {
        pendingSave.current.delete(date);
        setSaveState("error");
        setSaveError(err.message || "Couldn't save. Your last change isn't stored.");
      }
    });
  };

  const blocks = logs[day] || [];
  const items = blocks.map((b, i) => ({ ...b, index: i })).filter((b) => b.type === "text")
    .sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99") || a.index - b.index);
  const dayMeetings = meetings.filter((m) => m.date === day).sort((a, b) => a.start.localeCompare(b.start));
  const projectName = (id) => projects.find((p) => p.id === id)?.name;
  const canEditMeeting = (m) => m.userId === me || isAdmin;

  const addItem = (e) => {
    e.preventDefault();
    const text = newText.trim();
    if (!text) return;
    persist(day, [...blocks, { type: "text", text, time: newTime || "", projectId: newProject || null, notes: "", status: "done" }]);
    setNewText(""); setNewTime("");
  };
  const updateItem = (index, patch) => persist(day, blocks.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  const removeItem = (index) => persist(day, blocks.filter((_, i) => i !== index));
  const commitEdit = () => {
    if (editIdx === null) return;
    const text = editText.trim();
    if (text && text !== blocks[editIdx]?.text) updateItem(editIdx, { text });
    setEditIdx(null);
  };

  const saveMeeting = async (draft) => {
    const body = { title: draft.title, date: draft.date, start: draft.start, end: draft.end, location: draft.location, projectId: draft.projectId, attendeeIds: draft.attendeeIds, notes: draft.notes };
    const { meeting } = draft.id ? await api.updateMeeting(workspaceId, draft.id, body) : await api.createMeeting(workspaceId, body);
    setMeetings((prev) => [...prev.filter((m) => m.id !== meeting.id), meeting]);
    setEditing(null);
    if (meeting.date !== day) setDay(meeting.date);
  };
  const removeMeeting = async (m) => {
    if (!window.confirm(`Delete "${m.title}"? Anyone you added will no longer see it.`)) return;
    const before = meetings;
    setMeetings((prev) => prev.filter((x) => x.id !== m.id));
    try { await api.deleteMeeting(workspaceId, m.id); } catch (err) { setMeetings(before); window.alert(err.message || "Couldn't delete the meeting."); }
  };

  const week = Array.from({ length: 7 }, (_, i) => shiftDate(weekStart, i));
  const doneCount = items.filter((i) => i.status !== "pending").length;

  return (
    <div className="tfh-fade-in pmy-activity">
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="tfh-display" style={{ fontSize: 26, fontWeight: 600, marginBottom: 4 }}>Activity Log</div>
          <div style={{ fontSize: 13.5, color: "var(--text-dim)" }}>Your meetings and what you got done, day by day. Your team sees it on the calendar and dashboard.</div>
        </div>
        <span className={`pmy-save-state ${saveState}`} role="status" aria-live="polite">
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "All changes saved" : saveState === "error" ? saveError : ""}
        </span>
      </div>

      <div className="pmy-week" role="tablist" aria-label="Week">
        <button className="tfh-btn tfh-btn-ghost" onClick={() => setDay(shiftDate(day, -7))} aria-label="Previous week"><ChevronLeft size={16} /></button>
        {week.map((d) => {
          const meetingsN = meetings.filter((m) => m.date === d).length;
          const itemsN = (logs[d] || []).filter((b) => b.type === "text").length;
          const dt = new Date(`${d}T00:00:00`);
          return (
            <button key={d} role="tab" aria-selected={d === day} className={`pmy-week-day ${d === day ? "on" : ""} ${d === today ? "today" : ""}`} onClick={() => { setDay(d); setEditing(null); }}>
              <span className="pmy-week-dow">{dt.toLocaleDateString(undefined, { weekday: "short" })}</span>
              <span className="pmy-week-num">{dt.getDate()}</span>
              <span className="pmy-week-counts">{meetingsN > 0 && <span title={`${meetingsN} meeting${meetingsN > 1 ? "s" : ""}`} className="m">{meetingsN}</span>}{itemsN > 0 && <span title={`${itemsN} logged`} className="w">{itemsN}</span>}</span>
            </button>
          );
        })}
        <button className="tfh-btn tfh-btn-ghost" onClick={() => setDay(shiftDate(day, 7))} aria-label="Next week"><ChevronRight size={16} /></button>
        {day !== today && <button className="tfh-btn tfh-btn-ghost" onClick={() => setDay(today)} style={{ fontSize: 12 }}>Today</button>}
      </div>

      <div style={{ fontSize: 15, fontWeight: 700 }}>{longDate(day)}{day === today && <span className="pmy-today-tag">Today</span>}</div>
      {loadError && <div className="pmy-form-warn">{loadError} <button className="tfh-btn tfh-btn-ghost" onClick={load}>Retry</button></div>}

      <div className="pmy-activity-grid">
        <section className="tfh-card pmy-activity-card" aria-labelledby="pmy-meetings-h">
          <div className="pmy-activity-card-head">
            <h2 id="pmy-meetings-h"><CalendarClock size={15} /> Meetings</h2>
            {!editing && <button className="tfh-btn tfh-btn-ghost" onClick={() => setEditing(emptyMeeting(day))}><Plus size={14} /> Add meeting</button>}
          </div>
          {editing && !editing.id && (
            <MeetingForm initial={editing} users={users} projects={projects} currentUserId={me} sameDay={meetings.filter((m) => m.date === editing.date)} onSave={saveMeeting} onCancel={() => setEditing(null)} />
          )}
          {loading ? <div className="pmy-empty">Loading…</div> : dayMeetings.length === 0 && !editing ? (
            <div className="pmy-empty">No meetings this day.</div>
          ) : (
            <div className="pmy-list">
              {dayMeetings.map((m) => (editing?.id === m.id ? (
                <MeetingForm key={m.id} initial={{ ...m, end: m.end || "", projectId: m.projectId || "" }} users={users} projects={projects} currentUserId={me} sameDay={meetings.filter((x) => x.date === editing.date)} onSave={saveMeeting} onCancel={() => setEditing(null)} />
              ) : (
                <MeetingRow key={m.id} meeting={m} users={users} currentUserId={me} canEdit={canEditMeeting} onEdit={(x) => setEditing({ ...x })} onDelete={removeMeeting} />
              )))}
            </div>
          )}
        </section>

        <section className="tfh-card pmy-activity-card" aria-labelledby="pmy-work-h">
          <div className="pmy-activity-card-head">
            <h2 id="pmy-work-h"><NotebookPen size={15} /> What I did</h2>
            {items.length > 0 && <span className="pmy-count">{doneCount} done{items.length - doneCount ? ` · ${items.length - doneCount} in progress` : ""}</span>}
          </div>
          <form onSubmit={addItem} className="pmy-work-add">
            <input className="tfh-input" placeholder={day === today ? "What did you work on today?" : "What did you work on?"} value={newText} onChange={(e) => setNewText(e.target.value)} maxLength={8000} aria-label="What you worked on" />
            <input type="time" className="tfh-input" value={newTime} onChange={(e) => setNewTime(e.target.value)} aria-label="Time (optional)" title="Time (optional)" />
            <select className="tfh-input" value={newProject} onChange={(e) => setNewProject(e.target.value)} aria-label="Project">
              <option value="">No project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button className="tfh-btn tfh-btn-accent" disabled={!newText.trim()}><Plus size={14} /> Add</button>
          </form>
          {loading ? <div className="pmy-empty">Loading…</div> : items.length === 0 ? (
            <div className="pmy-empty">Nothing logged yet. Add what you worked on above, one line per item.</div>
          ) : (
            <div className="pmy-list">
              {items.map((it) => {
                const pending = it.status === "pending";
                return (
                  <div key={it.index} className={`pmy-work ${pending ? "pending" : ""}`}>
                    <button type="button" className="pmy-work-status" onClick={() => updateItem(it.index, { status: pending ? "done" : "pending" })}
                      aria-label={pending ? `Mark "${it.text}" done` : `Mark "${it.text}" still in progress`} title={pending ? "In progress — click to mark done" : "Done — click to mark in progress"}>
                      {pending ? <Clock size={16} /> : <CircleCheck size={16} />}
                    </button>
                    <div className="pmy-work-body">
                      {editIdx === it.index ? (
                        <input autoFocus className="tfh-input" value={editText} onChange={(e) => setEditText(e.target.value)} onBlur={commitEdit}
                          onKeyDown={(e) => { if (e.key === "Enter") commitEdit(); if (e.key === "Escape") setEditIdx(null); }} aria-label="Edit item" />
                      ) : (
                        <button type="button" className="pmy-work-text" onClick={() => { setEditIdx(it.index); setEditText(it.text); }} title="Click to edit">{it.text}</button>
                      )}
                      <div className="pmy-work-meta">
                        {it.time && <span className="tfh-mono">{formatTimeLabel(it.time)}</span>}
                        {it.projectId && projectName(it.projectId) && <span className="pmy-meeting-project">{projectName(it.projectId)}</span>}
                        {pending && <span className="pmy-pending-tag">In progress</span>}
                      </div>
                    </div>
                    <button type="button" className="tfh-btn tfh-btn-ghost pmy-work-del" onClick={() => removeItem(it.index)} aria-label={`Remove "${it.text}"`}><Trash2 size={13} /></button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
