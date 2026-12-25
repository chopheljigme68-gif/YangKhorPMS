// Dashboard agenda: past and upcoming items, team panels.
import { useContext, useEffect, useMemo, useState } from "react";
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, FileText, FolderKanban, Link2,
  MessageSquare, Plus, X,
} from "lucide-react";
import { api } from "../../api.js";
import { formatTimeLabel, formatTimeRange } from "../../lib/format.js";
import { dayAndDate, localDateStr, shiftDateStr, shortDate } from "../../lib/dates.js";
import { isAssignedTo } from "../../lib/tasks.js";
import { ActivityStatusChip, ActivityStatusPicker } from "../../components/ActivityStatus.jsx";
import { DateField } from "../../components/DateField.jsx";
import { AgendaOwnerContext, Avatar, PriorityChip, Spinner, ViewerContext } from "../../components/common.jsx";

const activityItemsFrom = (logEntry, author) =>
  ((logEntry?.content) || [])
    .map((block, blockIndex) => ({ block, blockIndex }))
    .filter(({ block }) => block.type === "text" && block.text?.trim())
    .map(({ block, blockIndex }) => ({
      time: block.time || null,
      label: block.text,
      kind: "activity",
      status: block.status,
      block,
      blockIndex,
      logId: logEntry.id,
      entryDate: logEntry.entryDate,
      author,
    }));

export const mergeAgenda = (tasksToday, logEntry, author) => {
  const items = [
    ...tasksToday.map((t) => ({ time: t.dueTime || null, endTime: t.endTime || null, label: t.title, kind: "task", task: t })),
    ...activityItemsFrom(logEntry, author),
  ];
  const timed = items.filter((i) => i.time).sort((a, b) => b.time.localeCompare(a.time));
  const untimed = items.filter((i) => !i.time);
  return [...timed, ...untimed];
};

export const buildPastItems = (pastTasks, pastLogEntries, author) => {
  const items = [
    ...pastTasks.map((t) => ({ dateStr: t.due, dateLabel: dayAndDate(t.due), label: t.title, kind: "task", task: t })),
    ...pastLogEntries.flatMap((l) =>
      activityItemsFrom(l, author).map((item) => ({ ...item, dateStr: l.entryDate, dateLabel: dayAndDate(l.entryDate) }))
    ),
  ];
  return items.sort((a, b) => b.dateStr.localeCompare(a.dateStr));
};

export const buildUpcomingItems = (upcomingTasks, dateTone) =>
  upcomingTasks.map((t) => ({
    dateStr: t.due, dateLabel: dayAndDate(t.due), label: t.title,
    time: t.dueTime || null, endTime: t.endTime || null,
    kind: "task", task: t, dateTone,
  }));

const AssignedByChip = ({ task, compact }) => {
  const { membersById } = useContext(ViewerContext);
  const ownerId = useContext(AgendaOwnerContext);
  if (!task?.createdBy || !task.createdByName) return null;
  if (ownerId && isAssignedTo(task, ownerId)) {
    if (task.createdBy === ownerId) return null;
  } else {
    // No owner (board cards, mixed lists): hide only when EVERY assignee is
    // the creator, i.e. it's purely self-entered work.
    const assignees = [task.assigneeId, task.assignee2Id].filter(Boolean);
    if (assignees.length > 0 && assignees.every((id) => id === task.createdBy)) return null;
  }

  const person = membersById?.get(task.createdBy) || { id: task.createdBy, name: task.createdByName, initials: initialsOf(task.createdByName) };
  const shown = compact ? String(task.createdByName).split(" ")[0] : task.createdByName;

  return (
    <span
      className="tfh-assigned-by"
      title={`Assigned by ${task.createdByName}`}
    >
      <Avatar member={person} size={compact ? 14 : 17} />
      {!compact && <span className="tfh-assigned-by-label">from</span>}
      <span className="tfh-assigned-by-name">{shown}</span>
    </span>
  );
};

// Two letters from a name, matching how the server builds them, so a person
// missing from the roster still gets a sensible avatar rather than a blank.
const initialsOf = (name) =>
  String(name || "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase() || "?";

const AgendaRow = ({ item, onOpen, onOpenActivity, grouped }) => {
  const activate =
    item.kind === "task" ? () => onOpen(item.task)
    : item.kind === "activity" && onOpenActivity ? () => onOpenActivity(item)
    : null;

  return (
  <div style={{ display: "flex", flexDirection: "column" }}>
    <div
      onClick={activate || undefined}
      onKeyDown={activate ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } } : undefined}
      role={activate ? "button" : undefined}
      tabIndex={activate ? 0 : undefined}
      className={activate ? "tfh-agenda-row" : undefined}
      style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "7px 8px", borderRadius: 8, cursor: activate ? "pointer" : "default" }}
    >
      {/* Inside a date group the heading already carries the date, so an
          untimed row shows nothing here rather than a column of "Anytime". */}
      {(item.time || item.dateLabel || !grouped) && (
        <span
          className="tfh-mono tfh-agenda-time"
          style={{
            fontWeight: item.dateLabel ? 600 : 400,
            color: item.time ? "var(--clock)" : item.dateLabel ? (item.dateTone || "var(--date-scheduled)") : "var(--text-faint)",
          }}
        >
          {item.time ? formatTimeRange(item.time, item.endTime) : item.dateLabel || "Anytime"}
        </span>
      )}
      <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: 12.5,
            color: (item.kind === "task" && item.task.status === "done") || item.status === "done" ? "var(--text-dim)" : "var(--text)",
            textDecoration: item.status === "done" ? "line-through" : "none",
          }}
        >
          {item.label}
        </span>
        {item.kind === "task" && <PriorityChip level={item.task.priority} />}
        {item.kind === "activity" && <ActivityStatusChip status={item.status} />}
        {/* An activity carrying extra detail advertises it, so it's obvious
            there's something behind the click rather than a dead row. */}
        {item.kind === "activity" && (item.block?.notes || (item.block?.links || []).length > 0) && (
          <span className="tfh-chip" style={{ fontSize: 9.5, background: "var(--raised)", color: "var(--text-faint)" }}>
            {(item.block.links || []).length > 0 ? <Link2 size={9} /> : <FileText size={9} />} details
          </span>
        )}
        {item.kind === "task" && item.dateLabel && !item.time && item.task.dueTime && (
          <span className="tfh-mono" style={{ fontSize: 10.5, color: "var(--clock)", marginLeft: "auto" }}>{formatTimeRange(item.task.dueTime, item.task.endTime)}</span>
        )}
      </div>
      {item.kind === "task" && <AssignedByChip task={item.task} />}
    </div>
    {item.kind === "task" && item.task.lastCommentBody && (
      <div onClick={() => onOpen(item.task)} style={{ marginLeft: item.dateLabel ? 62 : 66, marginBottom: 4, paddingLeft: 10, borderLeft: "2px solid var(--comment-note-line)", cursor: "pointer" }}>
        <span style={{ fontSize: 11, color: "var(--comment-note)", fontWeight: 500 }}>
          <MessageSquare size={9} style={{ display: "inline", marginRight: 4, verticalAlign: "middle" }} />
          {item.task.lastCommentAuthor ? `${item.task.lastCommentAuthor}: ` : ""}{item.task.lastCommentBody}
          {item.task.commentCount > 1 ? `  (+${item.task.commentCount - 1} more)` : ""}
        </span>
      </div>
    )}
  </div>
  );
};

export const ActivityDetailModal = ({ item, projects, onClose, currentUserId, onSetStatus }) => {
  const block = item.block || {};
  const links = block.links || [];
  const [status, setStatus] = useState(block.status || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only the person whose log this is can mark it off — the server enforces
  // the same rule, this just doesn't offer what would be refused.
  const isMine = item.author?.id && item.author.id === currentUserId;

  const changeStatus = async (next) => {
    setBusy(true); setError("");
    try {
      await onSetStatus(item, next);
      setStatus(next);
    } catch (err) {
      setError(err.message || "Couldn't update that.");
    } finally {
      setBusy(false);
    }
  };
  const projectName = projects?.find((p) => p.id === block.projectId)?.name;
  const dayLabel = item.entryDate
    ? new Date(`${item.entryDate}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })
    : "";

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="tfh-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="tfh-card tfh-modal-card" style={{ width: "100%", maxWidth: 480, maxHeight: "88vh", overflowY: "auto", padding: 22 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 14 }}>
          <div>
            <span className="tfh-display" style={{ fontSize: 19, fontWeight: 600 }}>Logged activity</span>
            <div style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 2 }}>{dayLabel}</div>
          </div>
          <button className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
          {item.author && <Avatar member={item.author} size={24} />}
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{item.author?.name || "Team member"}</span>
          {block.time && (
            <span className="tfh-chip tfh-mono" style={{ background: "var(--clock-soft)", color: "var(--clock)" }}>
              <Clock size={10} /> {formatTimeLabel(block.time)}
            </span>
          )}
          {projectName && (
            <span className="tfh-chip" style={{ background: "var(--raised)", color: "var(--text-dim)" }}>
              <FolderKanban size={10} /> {projectName}
            </span>
          )}
        </div>

        <label className="tfh-label">What was worked on</label>
        <div style={{ fontSize: 13.5, lineHeight: 1.55, whiteSpace: "pre-wrap", background: "var(--raised)", padding: "11px 13px", borderRadius: 10, marginBottom: 14 }}>
          {block.text}
        </div>

        {block.notes && (
          <>
            <label className="tfh-label">Notes from activity</label>
            <div style={{ fontSize: 12.5, lineHeight: 1.5, whiteSpace: "pre-wrap", color: "var(--text-dim)", marginBottom: 14 }}>{block.notes}</div>
          </>
        )}

        {links.length > 0 && (
          <>
            <label className="tfh-label">Links</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
              {links.map((l, i) => (
                <a
                  key={i} href={l.url} target="_blank" rel="noopener noreferrer"
                  style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: "var(--accent)", textDecoration: "none", background: "var(--raised)", padding: "8px 10px", borderRadius: 8 }}
                >
                  <Link2 size={12} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.label || l.url}</span>
                </a>
              ))}
            </div>
          </>
        )}

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", borderTop: "1px solid var(--line)", paddingTop: 16 }}>
          {isMine ? (
            <ActivityStatusPicker status={status} busy={busy} onChange={changeStatus} />
          ) : status ? (
            <ActivityStatusChip status={status} size={11} />
          ) : (
            <span style={{ fontSize: 11.5, color: "var(--text-faint)" }}>Only {item.author?.name || "the owner"} can mark this off</span>
          )}
          <button className="tfh-btn tfh-btn-accent" onClick={onClose}>Close</button>
        </div>
        {error && <div style={{ fontSize: 12, color: "var(--pri-high)", marginTop: 8, textAlign: "right" }}>{error}</div>}
      </div>
    </div>
  );
};

export const GroupedAgenda = ({ items, onOpen, onOpenActivity }) => {
  const groups = [];
  for (const item of items) {
    if (!item.dateLabel) { groups.push({ date: null, items: [item] }); continue; }
    const last = groups[groups.length - 1];
    if (last && last.date === item.dateLabel) last.items.push(item);
    else groups.push({ date: item.dateLabel, items: [item] });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {groups.map((group, gi) =>
        group.date === null ? (
          <AgendaRow key={`u${gi}`} item={group.items[0]} onOpen={onOpen} onOpenActivity={onOpenActivity} />
        ) : (
          <div key={`${group.date}-${gi}`} style={{ marginBottom: 6 }}>
            <div className="tfh-mono" style={{ fontSize: 11.5, fontWeight: 700, color: "var(--date-scheduled)", padding: "6px 2px 3px" }}>
              {group.date}
            </div>
            <div style={{ borderLeft: "2px solid var(--line)", marginLeft: 6, paddingLeft: 8 }}>
              {group.items.map((item, i) => (
                // dateLabel is stripped so the row shows its time (or
                // nothing) instead of repeating the heading it sits under.
                <AgendaRow key={i} grouped item={{ ...item, dateLabel: null }} onOpen={onOpen} onOpenActivity={onOpenActivity} />
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
};

export const TeamMemberAgenda = ({ member, items, onOpen, onOpenActivity, emptyText, onAssignTask, pendingCount, dragProps, dragging }) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className="tfh-card"
      {...(dragProps || {})}
      style={{ padding: expanded ? 16 : "10px 14px", opacity: dragging ? 0.45 : 1, cursor: dragProps ? "grab" : undefined }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button
          onClick={() => setExpanded((e) => !e)}
          style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0, background: "none", border: "none", cursor: "pointer", padding: 0 }}
          title={dragProps ? `${member.name} — drag to reorder` : member.name}
        >
          <Avatar member={member} size={22} />
          <span style={{ fontSize: 12.5, fontWeight: 700, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{member.name}</span>
        </button>
        {/* Assign Task → opens Quick Add prefilled for this member */}
        <button
          onClick={(e) => { e.stopPropagation(); onAssignTask(member); }}
          className="tfh-btn tfh-btn-ghost"
          style={{ fontSize: 11, padding: "3px 8px", flexShrink: 0 }}
          title={`Assign a task to ${member.name}`}
        >
          <Plus size={12} /> Assign task
        </button>
        {/* Bigger, red item count (the Chief asked for larger red numbers) */}
        <button onClick={() => setExpanded((e) => !e)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {items.length > 0 && (
            <span style={{ fontSize: 15, fontWeight: 800, color: "var(--pri-high)" }}>{items.length}</span>
          )}
          {expanded ? <ChevronUp size={14} color="var(--text-faint)" /> : <ChevronDown size={14} color="var(--text-faint)" />}
        </button>
      </div>
      {expanded && (
        <div className="tfh-expand-in" style={{ marginTop: 10 }}>
          {items.length > 0 ? (
            <AgendaOwnerContext.Provider value={member.id}>
              <GroupedAgenda items={items} onOpen={onOpen} onOpenActivity={onOpenActivity} />
            </AgendaOwnerContext.Provider>
          ) : (
            <div style={{ fontSize: 11.5, color: "var(--text-faint)", padding: "0 8px" }}>{emptyText}</div>
          )}
        </div>
      )}
    </div>
  );
};

export const TEAM_TABS = [
  { id: "past", label: "Past" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "pending", label: "Pending" },
];

export const MY_VIEWS = [
  { id: "today", label: "Today", title: "My Today's Collabs" },
  { id: "past", label: "Past", title: "My Past Collabs" },
  { id: "complete", label: "Complete", title: "My Completed Collabs" },
  { id: "pending", label: "Pending", title: "My Pending Collabs" },
];

export const AllTeamsCollabsPanel = ({ workspaceId, day, setDay, tasks, users, currentUser, onOpen, onOpenActivity }) => {
  const [dayLogs, setDayLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.getTeamActivityLogs(workspaceId, day, day)
      .then((r) => { if (!cancelled) setDayLogs(r.logs); })
      .catch(() => { if (!cancelled) setDayLogs([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [workspaceId, day]);

  const rows = useMemo(() => {
    const byUser = new Map(users.map((u) => [u.id, u]));
    const items = [
      ...tasks
        .filter((t) => t.due === day)
        .map((t) => ({ time: t.dueTime || null, endTime: t.endTime || null, label: t.title, kind: "task", task: t, person: byUser.get(t.assigneeId) })),
      ...dayLogs.flatMap((log) =>
        activityItemsFrom(log, byUser.get(log.userId) || { name: log.userName, color: log.userColor, initials: log.userInitials })
          .map((item) => ({ ...item, person: item.author }))
      ),
    ];
    const timed = items.filter((i) => i.time).sort((a, b) => a.time.localeCompare(b.time));
    const untimed = items.filter((i) => !i.time);
    return [...timed, ...untimed];
  }, [tasks, dayLogs, users, day]);

  const doneCount = rows.filter((r) => r.kind === "activity" || r.task?.status === "done").length;
  const peopleCount = new Set(rows.map((r) => r.person?.id).filter(Boolean)).size;
  const isToday = day === localDateStr();

  const shiftDay = (delta) => setDay(shiftDateStr(day, delta));

  return (
    <div className="tfh-card tfh-fade-in" style={{ padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700 }}>All Teams Collabs</div>
          <div style={{ fontSize: 11.5, color: "var(--text-dim)", marginTop: 2 }}>
            {loading ? "Loading the day…" : `${rows.length} item${rows.length === 1 ? "" : "s"} across ${peopleCount} ${peopleCount === 1 ? "person" : "people"} · ${doneCount} logged or completed`}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={() => shiftDay(-1)} aria-label="Previous day"><ChevronLeft size={14} /></button>
          <DateField
            value={day} onChange={(v) => v && setDay(v)}
            style={{ width: 160 }} ariaLabel="Pick a day"
          />
          <button className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={() => shiftDay(1)} aria-label="Next day"><ChevronRight size={14} /></button>
          {!isToday && (
            <button className="tfh-btn tfh-btn-ghost" style={{ fontSize: 11, padding: "4px 9px" }} onClick={() => setDay(localDateStr())}>Today</button>
          )}
        </div>
      </div>

      {loading ? (
        <div style={{ padding: "18px 8px", textAlign: "center" }}><Spinner size={18} /></div>
      ) : rows.length === 0 ? (
        <div style={{ fontSize: 12, color: "var(--text-faint)", padding: "4px 8px" }}>
          Nothing scheduled or logged by anyone on {shortDate(day)}.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column" }}>
          {rows.map((item, i) => (
            <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <div style={{ paddingTop: 8, flexShrink: 0 }} title={item.person?.name}>
                <Avatar member={item.person} size={22} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <AgendaOwnerContext.Provider value={item.person?.id || null}>
                  <AgendaRow item={item} onOpen={onOpen} onOpenActivity={onOpenActivity} />
                </AgendaOwnerContext.Provider>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const TEAM_COLUMN_PCT_KEY = "pmyangkhor.dashboard.teamPct";

export const TEAM_COLUMN_DEFAULT_PCT = 53;

const TEAM_COLUMN_MIN_PCT = 28;

const TEAM_COLUMN_MAX_PCT = 72;

export const clampTeamPct = (p) =>
  Math.min(TEAM_COLUMN_MAX_PCT, Math.max(TEAM_COLUMN_MIN_PCT, Math.round(p * 10) / 10));
