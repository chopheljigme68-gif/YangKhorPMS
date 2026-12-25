// Calendar: Team or My calendar.
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Users, X } from "lucide-react";
import { api } from "../api.js";
import { PRIORITIES } from "../lib/constants.js";
import { formatTimeLabel, memberById } from "../lib/format.js";
import { localDateStr } from "../lib/dates.js";
import { ReminderTag } from "../components/DateField.jsx";
import { Avatar, PriorityChip } from "../components/common.jsx";
import { MeetingRow, useMeetingsLive } from "../components/meetings.jsx";

/* ------------------------------------------------------------------ */
/* Calendar — Team (everyone, or one member) or My calendar             */
/* ------------------------------------------------------------------ */
const CALENDAR_MODE_KEY = "pmyangkhor.calendar.mode";

export const CalendarView = ({ tasks, users, onOpen, workspaceId, canManage, currentUser }) => {
  const [cursor, setCursor] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [selected, setSelected] = useState(() => new Date().getDate());
  const [holidays, setHolidays] = useState([]);
  const [addingHoliday, setAddingHoliday] = useState(false);
  const [holidayName, setHolidayName] = useState("");
  const [savingHoliday, setSavingHoliday] = useState(false);
  const [mode, setModeState] = useState(() => { try { return localStorage.getItem(CALENDAR_MODE_KEY) === "mine" ? "mine" : "team"; } catch { return "team"; } });
  const [memberId, setMemberId] = useState("all");
  const [meetings, setMeetings] = useState([]);
  const me = currentUser?.id;
  const setMode = (m) => { setModeState(m); try { localStorage.setItem(CALENDAR_MODE_KEY, m); } catch { /* private mode */ } };

  const loadHolidays = async () => {
    try {
      const { holidays } = await api.getHolidays(workspaceId);
      setHolidays(holidays);
    } catch { /* non-critical, calendar still works without it */ }
  };
  useEffect(() => { loadHolidays(); }, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = localDateStr();
  const dateStr = (d) => `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const monthFrom = dateStr(1);
  const monthTo = dateStr(daysInMonth);

  // Meetings for the month shown. "My calendar" asks only for mine.
  const loadSeq = useRef(0);
  const loadMeetings = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const { meetings: list } = await api.listMeetings(workspaceId, monthFrom, monthTo, mode === "mine");
      if (seq === loadSeq.current) setMeetings(list);
    } catch { /* the calendar still shows tasks */ }
  }, [workspaceId, monthFrom, monthTo, mode]);
  useEffect(() => { loadMeetings(); }, [loadMeetings]);
  useMeetingsLive(loadMeetings);

  const involves = (id) => (t) => t.assigneeId === id || t.assignee2Id === id;
  const focusId = mode === "mine" ? me : memberId === "all" ? null : memberId;
  const shownTasks = focusId ? tasks.filter(involves(focusId)) : tasks;
  const shownMeetings = mode === "mine" || !focusId ? meetings : meetings.filter((m) => m.userId === focusId || m.attendeeIds.includes(focusId));
  const people = users.filter((u) => u.role !== "executive");

  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  // One time-ordered agenda per day: meetings and tasks together; untimed tasks last.
  const agendaOn = (d) => {
    const ds = dateStr(d);
    return [
      ...shownMeetings.filter((m) => m.date === ds).map((m) => ({ kind: "meeting", key: `m:${m.id}`, time: m.start, meeting: m })),
      ...shownTasks.filter((t) => t.due === ds).map((t) => ({ kind: "task", key: `t:${t.id}`, time: t.dueTime || "", task: t })),
    ].sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99"));
  };
  const holidayOn = (d) => holidays.find((h) => h.date === dateStr(d));
  const selectedValid = selected && selected <= daysInMonth ? selected : null;
  const agenda = selectedValid ? agendaOn(selectedValid) : [];
  const selectedHoliday = selectedValid ? holidayOn(selectedValid) : null;
  const focusName = focusId && focusId !== me ? memberById(users, focusId)?.name.split(" ")[0] : null;

  const submitHoliday = async (e) => {
    e.preventDefault();
    if (!selectedValid || !holidayName.trim()) return;
    setSavingHoliday(true);
    try {
      const { holiday } = await api.addHoliday(workspaceId, dateStr(selectedValid), holidayName.trim());
      setHolidays((prev) => [...prev.filter((h) => h.date !== holiday.date), holiday]);
      setHolidayName("");
      setAddingHoliday(false);
    } finally {
      setSavingHoliday(false);
    }
  };

  const removeHoliday = async (id) => {
    await api.deleteHoliday(workspaceId, id);
    setHolidays((prev) => prev.filter((h) => h.id !== id));
  };

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="tfh-display" style={{ fontSize: 26, fontWeight: 600, marginBottom: 4 }}>Calendar</div>
          <div style={{ fontSize: 13.5, color: "var(--text-dim)" }}>
            {mode === "mine" ? "Your meetings and tasks." : focusName ? `${focusName}'s meetings and tasks.` : "Everyone's meetings and tasks."} Holidays are marked in gold.
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {mode === "team" && (
            <select className="tfh-input" value={memberId} onChange={(e) => setMemberId(e.target.value)} aria-label="Whose calendar" style={{ width: 180, fontSize: 12.5 }}>
              <option value="all">Everyone</option>
              {people.map((u) => <option key={u.id} value={u.id}>{u.id === me ? `${u.name} (you)` : u.name}</option>)}
            </select>
          )}
          <div className="pmy-seg" role="radiogroup" aria-label="Calendar">
            <button role="radio" aria-checked={mode === "team"} className={mode === "team" ? "on" : ""} onClick={() => setMode("team")}><Users size={14} /> Team</button>
            <button role="radio" aria-checked={mode === "mine"} className={mode === "mine" ? "on" : ""} onClick={() => setMode("mine")}><CalendarDays size={14} /> My calendar</button>
          </div>
        </div>
      </div>

      <div className="pmy-calendar-grid">
        <div className="tfh-card" style={{ padding: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
            <button className="tfh-btn tfh-btn-ghost" onClick={() => setCursor(new Date(year, month - 1, 1))} aria-label="Previous month"><ChevronLeft size={16} /></button>
            <span style={{ fontSize: 14, fontWeight: 700 }}>{cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span>
            <button className="tfh-btn tfh-btn-ghost" onClick={() => setCursor(new Date(year, month + 1, 1))} aria-label="Next month"><ChevronRight size={16} /></button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6, marginBottom: 6 }}>
            {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <div key={i} style={{ fontSize: 11, color: "var(--text-faint)", textAlign: "center", fontWeight: 600 }}>{d}</div>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6 }}>
            {cells.map((d, i) => {
              if (!d) return <div key={i} />;
              const ds = dateStr(d);
              const items = agendaOn(d);
              const meetingN = items.filter((x) => x.kind === "meeting").length;
              const holiday = holidayOn(d);
              const isToday = ds === todayStr;
              const isSelected = selectedValid === d;
              return (
                <button
                  key={i} onClick={() => setSelected(isSelected ? null : d)} title={holiday?.name}
                  aria-label={`${d}: ${meetingN} meeting${meetingN === 1 ? "" : "s"}, ${items.length - meetingN} task${items.length - meetingN === 1 ? "" : "s"}`}
                  style={{
                    aspectRatio: "1", borderRadius: 10,
                    border: isSelected ? "1.5px solid var(--accent)" : holiday ? "1px solid var(--pri-medium)" : "1px solid var(--line)",
                    background: holiday ? "var(--accent-soft)" : isToday ? "var(--accent-soft)" : "var(--raised)",
                    color: "var(--text)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, padding: 2,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: isToday || holiday ? 700 : 500 }}>{d}</span>
                  <div style={{ display: "flex", gap: 2 }}>
                    {holiday && <span style={{ width: 4, height: 4, borderRadius: 999, background: "#D9A22E" }} />}
                    {items.slice(0, 4).map((x) => (x.kind === "meeting"
                      ? <span key={x.key} className="pmy-dot-meeting" />
                      : <span key={x.key} style={{ width: 4, height: 4, borderRadius: 999, background: PRIORITIES[x.task.priority].color }} />))}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="pmy-calendar-legend"><span><span className="pmy-dot-meeting" /> Meeting</span><span><span className="pmy-dot-task" /> Task (by priority)</span><span><span className="pmy-dot-holiday" /> Holiday</span></div>
        </div>

        <div className="tfh-card" style={{ padding: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 12 }}>
            {selectedValid ? new Date(dateStr(selectedValid) + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : "Pick a day"}
          </div>

          {selectedValid && selectedHoliday && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: "var(--accent-soft)", borderRadius: 9, padding: "8px 10px", marginBottom: 12 }}>
              <span style={{ fontSize: 12.5, color: "var(--accent)", fontWeight: 600 }}>🎉 {selectedHoliday.name}</span>
              {canManage && <button onClick={() => removeHoliday(selectedHoliday.id)} className="tfh-btn tfh-btn-ghost" style={{ padding: 3 }} aria-label="Remove holiday"><X size={12} /></button>}
            </div>
          )}
          {selectedValid && !selectedHoliday && canManage && (
            addingHoliday ? (
              <form onSubmit={submitHoliday} style={{ display: "flex", gap: 6, marginBottom: 12 }}>
                <input autoFocus className="tfh-input" placeholder="Holiday name" value={holidayName} onChange={(e) => setHolidayName(e.target.value)} style={{ fontSize: 12.5 }} />
                <button className="tfh-btn tfh-btn-accent" disabled={savingHoliday || !holidayName.trim()} style={{ flexShrink: 0, fontSize: 12 }}>{savingHoliday ? "…" : "Add"}</button>
              </form>
            ) : (
              <button onClick={() => setAddingHoliday(true)} className="tfh-btn tfh-btn-ghost" style={{ fontSize: 11.5, marginBottom: 12 }}>+ Mark as holiday</button>
            )
          )}

          {selectedValid && agenda.length === 0 && <div style={{ fontSize: 12.5, color: "var(--text-faint)" }}>{mode === "mine" ? "Nothing on your calendar this day." : "Nothing scheduled this day."}</div>}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {agenda.map((x) => {
              if (x.kind === "meeting") {
                return <MeetingRow key={x.key} meeting={x.meeting} users={users} currentUserId={me} canEdit={() => false} showOwner={mode === "team"} compact />;
              }
              const t = x.task;
              const a = memberById(users, t.assigneeId);
              return (
                <button key={x.key} onClick={() => onOpen(t)} style={{ textAlign: "left", background: "var(--raised)", border: "1px solid var(--line)", borderRadius: 10, padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {t.dueTime && <span className="tfh-mono" style={{ fontSize: 11, color: "var(--clock)" }}>{t.endTime ? `${formatTimeLabel(t.dueTime)} – ${formatTimeLabel(t.endTime)}` : formatTimeLabel(t.dueTime)}</span>}
                    <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>{t.title}<ReminderTag from={t.reminderFrom} style={{ marginLeft: 6 }} /></span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <PriorityChip level={t.priority} />
                    <Avatar member={a} size={20} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
