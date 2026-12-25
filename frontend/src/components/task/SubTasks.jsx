// Sub-task form and list, status history.
import { useEffect, useMemo, useState } from "react";
import { Flag, History, Layers, Plus } from "lucide-react";
import { api } from "../../api.js";
import { assignable } from "../../roles.js";
import { STAGES, STATUS_LABEL } from "../../lib/constants.js";
import { localDateStr, shortDate } from "../../lib/dates.js";
import { isAssignedTo } from "../../lib/tasks.js";
import { DateField, ReminderTag } from "../DateField.jsx";
import { Spinner } from "../common.jsx";
import { People, StateIcon, taskKey, TaskProps } from "./TaskCard.jsx";

// A sub-task is a full task (it opens in the same dialog); this form is the
// short version of the task form, so one can be planned without leaving the parent.
const emptySubTask = (parent, currentUserId) => ({
  title: "", description: "", assigneeId: parent.assigneeId || currentUserId, assignee2Id: "",
  due: parent.due || "", dueTime: "", endTime: "", status: "todo", urgent: false,
});

const SubTaskForm = ({ parent, users, workspaceId, currentUserId, onCreated, onClose }) => {
  const people = assignable(users);
  const [form, setForm] = useState(() => {
    const f = emptySubTask(parent, currentUserId);
    return people.some((u) => u.id === f.assigneeId) ? f : { ...f, assigneeId: people[0]?.id || "" };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const timeError = form.endTime && (!form.dueTime || form.endTime <= form.dueTime);

  const add = async (e) => {
    e?.preventDefault();
    if (!form.title.trim() || timeError) return;
    setBusy(true); setError("");
    try {
      await api.createTask(workspaceId, parent.projectId, {
        title: form.title.trim(), description: form.description.trim(), parentId: parent.id,
        assigneeId: form.assigneeId, assignee2Id: form.assignee2Id || null,
        due: form.due || null, dueTime: form.dueTime || null, endTime: form.endTime || null,
        status: form.status, priority: form.urgent ? "high" : "medium",
      });
      // Ready for the next one, keeping who and when.
      setForm((f) => ({ ...f, title: "", description: "", urgent: false }));
      onCreated?.();
    } catch (err) { setError(err.message || "Couldn't add the sub-task"); }
    finally { setBusy(false); }
  };

  return (
    <form className="pmy-subtask-form detailed" onSubmit={add}>
      <input className="tfh-input span2" autoFocus placeholder="Sub-task title" value={form.title} onChange={set("title")}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }} aria-label="Sub-task title" />
      <textarea className="tfh-input span2" rows={2} placeholder="Description (optional)" value={form.description} onChange={set("description")} aria-label="Sub-task description" />
      <label><span className="tfh-label">Assignee</span>
        <select className="tfh-input" value={form.assigneeId} onChange={set("assigneeId")}>
          {people.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? ` — ${u.title}` : ""}</option>)}
        </select>
      </label>
      <label><span className="tfh-label">Collaborator</span>
        <select className="tfh-input" value={form.assignee2Id} onChange={set("assignee2Id")}>
          <option value="">— nobody else —</option>
          {people.filter((u) => u.id !== form.assigneeId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </label>
      <label><span className="tfh-label">Due date</span>
        <DateField value={form.due} onChange={(v) => setForm((f) => ({ ...f, due: v }))} ariaLabel="Sub-task due date" />
      </label>
      <label><span className="tfh-label">Status</span>
        <select className="tfh-input" value={form.status} onChange={set("status")}>
          {STAGES.filter((st) => st.id !== "done").map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}
        </select>
      </label>
      <label><span className="tfh-label">Time from</span>
        <input type="time" className="tfh-input" value={form.dueTime}
          onChange={(e) => setForm((f) => ({ ...f, dueTime: e.target.value, endTime: e.target.value ? f.endTime : "" }))} />
      </label>
      <label><span className="tfh-label">Time to</span>
        <input type="time" className="tfh-input" value={form.endTime} disabled={!form.dueTime} min={form.dueTime || undefined} onChange={set("endTime")} />
      </label>
      <label className="pmy-subtask-urgent span2">
        <input type="checkbox" checked={form.urgent} onChange={(e) => setForm((f) => ({ ...f, urgent: e.target.checked }))} />
        <Flag size={12} /> Mark as urgent
      </label>
      {timeError && <div className="span2" style={{ fontSize: 11, color: "var(--pri-high)" }}>The end time has to be after the start time.</div>}
      {error && <div className="span2" style={{ fontSize: 12, color: "var(--pri-high)" }}>{error}</div>}
      <div className="span2" style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <span style={{ marginRight: "auto", fontSize: 11, color: "var(--text-faint)", alignSelf: "center" }}>Files, links, comments and reminders: open the sub-task once it's added.</span>
        <button type="button" className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={onClose}>Done</button>
        <button className="tfh-btn tfh-btn-accent pmy-btn-sm" disabled={busy || !form.title.trim() || !form.assigneeId || timeError}>{busy ? "Adding…" : "Add sub-task"}</button>
      </div>
    </form>
  );
};

export const SubTasksPanel = ({ parent, tasks, users, workspaceId, canAdd, canManage, currentUserId, onOpenTask, onSetStatus, onCreated }) => {
  const children = useMemo(
    () => (tasks || []).filter((t) => t.parentId === parent.id)
      .sort((a, b) => (a.status === b.status ? (a.sequenceId || 0) - (b.sequenceId || 0) : a.status === "done" ? 1 : b.status === "done" ? -1 : 0)),
    [tasks, parent.id]
  );
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const done = children.filter((c) => c.status === "done").length;

  // Completes only. A done sub-task opens instead: reopening needs a reason.
  // The status change goes through the workspace, the same as a board tick.
  const toggle = async (child) => {
    if (child.status === "done") { onOpenTask(child); return; }
    setError("");
    try { await onSetStatus(child, "done"); }
    catch (err) { setError(err.message || "Couldn't update the sub-task"); }
  };

  return (
    <div className="pmy-subtasks">
      <div className="pmy-subtasks-head">
        <Layers size={14} /> <span>Sub-tasks</span>
        {children.length > 0 && <span className="pmy-count">{done}/{children.length}</span>}
        {children.length > 0 && (
          <span className="pmy-progress" aria-hidden><span style={{ width: `${Math.round((done / children.length) * 100)}%` }} /></span>
        )}
        {canAdd && !adding && (
          <button type="button" className="tfh-btn tfh-btn-ghost pmy-btn-sm" style={{ marginLeft: "auto" }} onClick={() => setAdding(true)}>
            <Plus size={13} /> Add sub-task
          </button>
        )}
      </div>
      {children.map((c) => {
        const canToggle = (canManage || isAssignedTo(c, currentUserId)) && c.status !== "done";
        return (
          <div key={c.id} className="pmy-subtask-row">
            <button type="button" className="pmy-icon-btn" disabled={!canToggle && c.status !== "done"} onClick={() => toggle(c)}
              aria-label={c.status === "done" ? "Open sub-task" : "Complete sub-task"} title={c.status === "done" ? "Completed — open it to reopen" : "Mark complete"}>
              <StateIcon status={c.status} size={14} />
            </button>
            <span className="pmy-key">{taskKey(c)}</span>
            <span className="pmy-subtask-body">
              <button type="button" className={`pmy-subtask-title ${c.status === "done" ? "done" : ""}`} onClick={() => onOpenTask(c)} title="Open sub-task">
                {c.title}<ReminderTag from={c.reminderFrom} style={{ marginLeft: 6 }} />
              </button>
              {c.description && <span className="pmy-subtask-desc">{c.description}</span>}
              <span className="pmy-subtask-props"><TaskProps task={c} users={users} compact /></span>
            </span>
            <People task={c} users={users} size={20} />
          </div>
        );
      })}
      {children.length === 0 && !adding && (
        <div className="pmy-muted-line">{canAdd ? "Break this task into smaller pieces, each with its own assignee, dates and status." : "No sub-tasks."}</div>
      )}
      {adding && (
        <SubTaskForm parent={parent} users={users} workspaceId={workspaceId} currentUserId={currentUserId}
          onCreated={onCreated} onClose={() => setAdding(false)} />
      )}
      {error && <div style={{ color: "var(--pri-high)", fontSize: 12, marginTop: 6 }}>{error}</div>}
    </div>
  );
};

// Every status change, with who made it and why it was reopened (BRD A, step 7).
export const StatusHistory = ({ workspaceId, projectId, taskId, status }) => {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api.getTaskHistory(workspaceId, projectId, taskId).then((r) => alive && setRows(r.history)).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [open, workspaceId, projectId, taskId, status]);
  return (
    <div style={{ marginTop: 14 }}>
      <button type="button" className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <History size={13} /> {open ? "Hide history" : "Status history"}
      </button>
      {open && (
        <div className="pmy-history">
          {rows === null && <Spinner size={14} />}
          {rows && rows.length === 0 && <div className="pmy-muted-line">No changes recorded yet.</div>}
          {rows && rows.map((h) => (
            <div key={h.id} className="pmy-history-row">
              <StateIcon status={h.toStatus} size={12} />
              <span>
                {h.fromStatus ? <>{STATUS_LABEL[h.fromStatus] || h.fromStatus} → </> : null}<strong>{STATUS_LABEL[h.toStatus] || h.toStatus}</strong>
                {h.changedByName && <> · {h.changedByName}</>}
                {h.reason && h.reason !== "Created" && <div className="pmy-history-reason">{h.reason}</div>}
              </span>
              <span className="pmy-history-when">{shortDate(localDateStr(new Date(h.createdAt)))}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
