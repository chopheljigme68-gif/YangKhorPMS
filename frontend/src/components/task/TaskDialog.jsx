// Create / edit task dialog.
import { useEffect, useRef } from "react";
import { AlertTriangle, Check, CornerDownRight, Flag, Layers, Lock, UserPlus, X } from "lucide-react";
import { assignable, canPlanProject, isPlanner } from "../../roles.js";
import { isUrgent, STAGES } from "../../lib/constants.js";
import { localDateStr, wouldBecomeReminder } from "../../lib/dates.js";
import { isAssignedTo } from "../../lib/tasks.js";
import { DateField, ReminderTag } from "../DateField.jsx";
import { taskKey } from "./TaskCard.jsx";
import { Attachments, Comments, DeleteButton, Links, PendingFilesLinks } from "./Attachments.jsx";
import { RemindersField } from "./Reminders.jsx";
import { RecurrenceField } from "./Recurrence.jsx";
import { StatusHistory, SubTasksPanel } from "./SubTasks.jsx";

/* ------------------------------------------------------------------ */
/* Task dialog                                                          */
/* ------------------------------------------------------------------ */
export const emptyDraft = (status, users, currentUserId, projectId) => ({
  id: null, title: "", description: "", meetingNotes: "", status: status || "todo", priority: "medium",
  assigneeId: currentUserId || users[0]?.id || "", assignee2Id: null, due: localDateStr(new Date()),
  dueTime: "", endTime: "", pendingLinks: [], pendingFiles: [], projectId: projectId || "",
  recurrence: null,
  // Reminder rows as the editor shows them; [] for a new task. On an
  // existing task this starts null (loading) and is filled from the server.
  reminderRows: [], originalReminders: [], remindersForSeries: false,
});

export const TaskDialog = ({ draft, setDraft, users, projects, onClose, onSave, onDelete, saving, saveError, uploadPhase, viewer, workspaceId, currentUserId, tasks, onOpenTask, onSetStatus, onTaskCreated }) => {
  const titleRef = useRef(null);
  useEffect(() => { titleRef.current?.focus(); }, []);

  // Ticking the last sub-task completes this task on the server; follow that
  // unless the status button was changed here.
  const liveStatus = (tasks || []).find((t) => t.id === draft.id)?.status;
  useEffect(() => {
    if (liveStatus && liveStatus !== draft.originalStatus && draft.status === draft.originalStatus) {
      setDraft((d) => ({ ...d, status: liveStatus, originalStatus: liveStatus }));
    }
  }, [liveStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // An existing task: rights come from the project it's in now. A new one:
  // any planner, and the project picker only offers projects they plan.
  const rightsProject = projects.find((p) => p.id === (draft.originalProjectId || draft.projectId));
  const canManage = draft.id ? canPlanProject(viewer, rightsProject) : isPlanner(viewer?.role);

  // Assignees update status only; the PM/BA plan everything else (BRD A).
  const isOwnTask = Boolean(draft.id) && isAssignedTo(draft, currentUserId);
  const canEditFields = canManage;
  const canChangeStatus = canManage || isOwnTask;
  const canAttach = canManage || isOwnTask;
  const canChangeAssignee = canManage;
  const canDelete = Boolean(draft.id) && canManage;
  const reopening = Boolean(draft.id) && draft.originalStatus === "done" && draft.status !== "done";
  const openChildren = draft.id ? (tasks || []).filter((t) => t.parentId === draft.id && t.status !== "done").length : 0;
  const people = assignable(users);
  const plannable = projects.filter((p) => p.name !== "General" && (!p.completedAt || p.id === draft.projectId) && (canPlanProject(viewer, p) || p.id === draft.projectId));

  return (
    <div className="tfh-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="tfh-card tfh-modal-card" style={{ width: "100%", maxWidth: 560, maxHeight: "88vh", overflowY: "auto", padding: 22 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {draft.id && taskKey(draft) && <span className="pmy-key-badge">{taskKey(draft)}</span>}
            {draft.parentId && (() => {
              const parent = (tasks || []).find((t) => t.id === draft.parentId);
              return parent ? (
                <button type="button" className="pmy-parent link" onClick={() => onOpenTask(parent)} title="Open the parent task">
                  <CornerDownRight size={11} /> Sub-task of {taskKey(parent) || parent.title}
                </button>
              ) : null;
            })()}
            {!draft.id && <span className="tfh-display" style={{ fontSize: 17, fontWeight: 600 }}>New task</span>}
          </span>
          <button className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        {draft.id && draft.createdByName && draft.createdBy !== draft.assigneeId && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text)", background: "var(--accent-soft)", padding: "9px 12px", borderRadius: 10, marginBottom: 14 }}>
            <UserPlus size={13} color="var(--accent)" />
            <span>Assigned by <strong>{draft.createdByName}</strong></span>
          </div>
        )}

        {!canEditFields && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-dim)", background: "var(--raised)", padding: "9px 12px", borderRadius: 10, marginBottom: 14 }}>
            <Lock size={13} />
            {isOwnTask
              ? "Assigned to you — update its status, add files and links, and comment. Its PM or BA plans the rest."
              : "View only — you can comment below. Only the assignee, or this project's PM or BA, can change it."}
          </div>
        )}

        <label className="tfh-label" htmlFor="tfh-title">Title</label>
        {(() => {
          // Stored label (unless just removed), else a live preview once an
          // overdue, unfinished activity is moved to a later date.
          const stored = draft.clearReminderFrom ? null : draft.reminderFrom;
          const preview = !stored && !draft.clearReminderFrom && wouldBecomeReminder(draft) ? draft.originalDue : null;
          const from = stored || preview;
          return (
            <div className="tfh-title-wrap" style={{ marginBottom: 14 }}>
              <input id="tfh-title" ref={titleRef} disabled={!canEditFields} className="tfh-input" placeholder="What needs doing?" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} style={{ opacity: canEditFields ? 1 : 0.7 }} />
              {from && (
                <ReminderTag
                  from={from}
                  pending={Boolean(preview)}
                  onClear={stored && canEditFields ? () => setDraft({ ...draft, clearReminderFrom: true }) : undefined}
                />
              )}
            </div>
          );
        })()}

        <label className="tfh-label" htmlFor="tfh-desc">Description</label>
        <textarea id="tfh-desc" disabled={!canEditFields} className="tfh-input" rows={3} placeholder="Add context so anyone on the team can pick this up" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} style={{ marginBottom: 18, resize: "vertical", opacity: canEditFields ? 1 : 0.7 }} />

        <label className="tfh-label" htmlFor="tfh-notes">
          Notes from Meeting/Discussion <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(minutes, decisions, follow-ups)</span>
        </label>
        <textarea
          id="tfh-notes" disabled={!canEditFields} className="tfh-input" rows={3}
          placeholder="What was discussed, what was decided, who does what next"
          value={draft.meetingNotes || ""}
          onChange={(e) => setDraft({ ...draft, meetingNotes: e.target.value })}
          style={{ marginBottom: 18, resize: "vertical", opacity: canEditFields ? 1 : 0.7 }}
        />

        {/* Sub-tasks: full tasks of their own, one level deep. */}
        {draft.id && !draft.parentId && (
          <SubTasksPanel
            parent={draft} tasks={tasks} users={users} workspaceId={workspaceId}
            canAdd={canEditFields} canManage={canManage} currentUserId={currentUserId} onOpenTask={onOpenTask}
            onSetStatus={onSetStatus} onCreated={onTaskCreated}
          />
        )}
        {!draft.id && (
          <div className="pmy-muted-line" style={{ marginBottom: 16 }}><Layers size={13} style={{ verticalAlign: -2 }} /> You can add sub-tasks once the task is saved.</div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
          <div>
            <label className="tfh-label">Assignee</label>
            <select disabled={!canChangeAssignee} className="tfh-input" value={draft.assigneeId} onChange={(e) => setDraft({ ...draft, assigneeId: e.target.value })} style={{ opacity: canChangeAssignee ? 1 : 0.7 }}>
              {people.map((m) => <option key={m.id} value={m.id}>{m.name}{m.title ? ` — ${m.title}` : ""}</option>)}
            </select>
          </div>
          <div>
            <label className="tfh-label">
              Collaborator <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(optional)</span>
            </label>
            <select
              disabled={!canChangeAssignee} className="tfh-input"
              value={draft.assignee2Id || ""}
              onChange={(e) => setDraft({ ...draft, assignee2Id: e.target.value || null })}
              style={{ opacity: canChangeAssignee ? 1 : 0.7 }}
              title="Someone who helps; the assignee stays accountable"
            >
              <option value="">— nobody else —</option>
              {people.filter((m) => m.id !== draft.assigneeId).map((m) => (
                <option key={m.id} value={m.id}>{m.name}{m.title ? ` — ${m.title}` : ""}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="tfh-label">Due date</label>
            <DateField disabled={!canEditFields} value={draft.due} onChange={(v) => setDraft({ ...draft, due: v })} ariaLabel="Due date" />
          </div>
          <div>
            <label className="tfh-label">Time from <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(optional)</span></label>
            <input
              type="time" disabled={!canEditFields} className="tfh-input"
              value={draft.dueTime || ""}
              onChange={(e) => {
                const dueTime = e.target.value;
                // Clearing the start clears the end too — an end time with
                // nothing to end is meaningless, and the server rejects it.
                setDraft({ ...draft, dueTime, endTime: dueTime ? draft.endTime : "" });
              }}
              style={{ opacity: canEditFields ? 1 : 0.7 }} aria-label="Start time"
            />
          </div>
          <div>
            <label className="tfh-label">Time to <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(optional)</span></label>
            <input
              type="time" disabled={!canEditFields || !draft.dueTime} className="tfh-input"
              value={draft.endTime || ""}
              min={draft.dueTime || undefined}
              onChange={(e) => setDraft({ ...draft, endTime: e.target.value })}
              style={{ opacity: canEditFields && draft.dueTime ? 1 : 0.7 }} aria-label="End time"
              title={draft.dueTime ? "When this finishes" : "Set a start time first"}
            />
            {draft.endTime && draft.dueTime && draft.endTime <= draft.dueTime && (
              <div style={{ fontSize: 11, color: "var(--pri-high)", marginTop: 4 }}>Has to be after the start time.</div>
            )}
          </div>
        </div>

        <RecurrenceField
          value={draft.recurrence || null}
          due={draft.due}
          disabled={!canEditFields}
          isOccurrence={!!draft.recurrenceParentId}
          stopRequested={!!draft.stopSeries}
          onChange={(recurrence) => setDraft({ ...draft, recurrence })}
          onStopSeries={(stop) => setDraft({ ...draft, stopSeries: stop })}
        />

        {/* Setting reminders follows the same rule as attaching to a task:
            its creator, its assignees, and managers (server: canTouchTask). */}
        <RemindersField draft={draft} setDraft={setDraft} disabled={Boolean(draft.id) && !canAttach} />

        <div style={{ marginBottom: 14 }}>
          <label className="tfh-label">Project</label>
          <select
            disabled={!canManage || Boolean(draft.parentId)} className="tfh-input" value={draft.projectId}
            onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}
          >
            <option value="" disabled>Choose a project…</option>
            <option value="__general__">No Specific Project (General)</option>
            {/* Only projects this person plans. Completed projects are filed
                away; a task already in one keeps it listed so it still shows. */}
            {plannable.map((p) => <option key={p.id} value={p.id}>{p.name}{p.completedAt ? " (completed)" : ""}</option>)}
          </select>
          {draft.id && <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 4 }}>{draft.parentId ? "A sub-task stays in its parent's project — move the parent to move both." : "You can move this task (and its sub-tasks) to a different project if it was filed by mistake."}</div>}
        </div>

        <div style={{ marginBottom: 14 }}>
          <label className="tfh-label" htmlFor="tfh-status">Status</label>
          <select
            id="tfh-status" className="tfh-input" value={draft.status}
            disabled={!canChangeStatus || (draft.originalStatus === "done" && !canManage)}
            onChange={(e) => setDraft({ ...draft, status: e.target.value })}
          >
            {STAGES.map((st) => (
              <option key={st.id} value={st.id} disabled={st.id === "done" && openChildren > 0 && draft.status !== "done"}>
                {st.label}{st.id === "done" && openChildren > 0 && draft.status !== "done" ? " (after its sub-tasks)" : ""}
              </option>
            ))}
          </select>
          {draft.id && draft.originalStatus === "done" && !canManage && (
            <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 4 }}>Completed. Only this project's PM or BA can reopen it.</div>
          )}
          {openChildren > 0 && draft.originalStatus !== "done" && (
            <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 4 }}>
              Completes by itself when its {openChildren} open sub-task{openChildren === 1 ? " is" : "s are"} ticked off below.
            </div>
          )}
          {reopening && (
            <>
              <label className="tfh-label" htmlFor="tfh-reopen" style={{ marginTop: 10 }}>Reason for reopening</label>
              <textarea
                id="tfh-reopen" className="tfh-input" rows={2} maxLength={500}
                placeholder="What still needs doing? The assignee is told."
                value={draft.reopenReason || ""} onChange={(e) => setDraft({ ...draft, reopenReason: e.target.value })}
                style={{ resize: "vertical" }}
              />
            </>
          )}
        </div>

        <div style={{ marginBottom: 14 }}>
          <div>
            <label className="tfh-label">Priority</label>
            <button
              type="button" disabled={!canEditFields}
              onClick={() => setDraft({ ...draft, priority: isUrgent(draft.priority) ? "medium" : "high" })}
              className="tfh-input"
              style={{ display: "flex", alignItems: "center", gap: 8, cursor: canEditFields ? "pointer" : "default", opacity: canEditFields ? 1 : 0.7, textAlign: "left", color: isUrgent(draft.priority) ? "var(--pri-high)" : "var(--text-dim)" }}
            >
              <span className={`tfh-checkbox ${isUrgent(draft.priority) ? "checked" : ""}`} style={{ pointerEvents: "none" }}>
                {isUrgent(draft.priority) && <Check size={11} color="var(--accent-ink)" strokeWidth={3} />}
              </span>
              <Flag size={13} /> Mark as urgent
            </button>
          </div>
        </div>

        {!draft.id && <PendingFilesLinks draft={draft} setDraft={setDraft} />}

        {draft.id && (
          <Attachments workspaceId={workspaceId} projectId={draft.projectId} taskId={draft.id} canAttach={canAttach} />
        )}

        {draft.id && (
          <Links workspaceId={workspaceId} projectId={draft.projectId} taskId={draft.id} canAttach={canAttach} />
        )}

        {draft.id && (
          <Comments workspaceId={workspaceId} projectId={draft.projectId} taskId={draft.id} canComment={true} currentUserId={currentUserId} />
        )}

        {draft.id && <StatusHistory workspaceId={workspaceId} projectId={draft.originalProjectId || draft.projectId} taskId={draft.id} status={draft.originalStatus} />}

        {saveError && (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12.5, color: "var(--pri-high)", background: "var(--raised)", border: "1px solid var(--pri-high)", padding: "10px 12px", borderRadius: 10, marginTop: 14, lineHeight: 1.5 }}>
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} /> {saveError}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid var(--line)", paddingTop: 16, marginTop: saveError ? 0 : undefined }}>
          {canDelete ? <DeleteButton onConfirm={() => onDelete(draft.id)} /> : <span />}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
            {canEditFields || canChangeStatus ? (
              <>
                <button className="tfh-btn" onClick={onClose} disabled={saving}>Cancel</button>
                <button className="tfh-btn tfh-btn-accent" disabled={!draft.title.trim() || saving || (reopening && !(draft.reopenReason || "").trim())} onClick={onSave}>
                  {uploadPhase ? "Uploading files…" : saving ? "Saving…" : draft.id ? "Save changes" : "Create task"}
                </button>
              </>
            ) : (
              <button className="tfh-btn tfh-btn-accent" onClick={onClose}>Close</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
