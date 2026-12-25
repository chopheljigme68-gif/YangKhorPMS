// Task cards, board columns and the list layout.
import React, { useMemo, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertCircle, Bell, CalendarClock, ChevronDown, Clock, CornerDownRight, FolderKanban, Layers,
  MessageSquare, Paperclip, Plus, Repeat, SignalMedium,
} from "lucide-react";
import { isUrgent, STAGES, STATUS_LABEL } from "../../lib/constants.js";
import { formatTimeRange, memberById } from "../../lib/format.js";
import { localDateStr, shortDate } from "../../lib/dates.js";
import { describeRecurrence } from "../../lib/recurrence.js";
import { isAssignedTo } from "../../lib/tasks.js";
import { ReminderTag } from "../DateField.jsx";
import { Avatar } from "../common.jsx";

/* ------------------------------------------------------------------ */
/* Task card + column                                                   */
/* ------------------------------------------------------------------ */
export const taskKey = (t) => (t?.projectIdentifier && t?.sequenceId ? `${t.projectIdentifier}-${t.sequenceId}` : "");

const isTaskOverdue = (t) => t.status !== "done" && !!t.due && t.due < localDateStr();

// Plane's state glyphs: an open ring for work not done, a filled check for
// done. Overdue is shown on the date, not by changing the state.
export const StateIcon = ({ status, size = 14 }) => {
  const box = { width: size, height: size, viewBox: "0 0 16 16", "aria-hidden": true, style: { flexShrink: 0 } };
  if (status === "done") return (
    <svg {...box}>
      <circle cx="8" cy="8" r="7" fill="var(--success)" />
      <path d="M5 8.2 7.1 10.2 11 6.2" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  if (status === "in_progress") return (
    <svg {...box}>
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--pri-medium)" strokeWidth="1.5" />
      <path d="M8 3.5a4.5 4.5 0 0 1 0 9z" fill="var(--pri-medium)" />
    </svg>
  );
  if (status === "blocked") return (
    <svg {...box}>
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--pri-high)" strokeWidth="1.5" />
      <path d="M4.6 11.4 11.4 4.6" stroke="var(--pri-high)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
  if (status === "on_hold") return (
    <svg {...box}>
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--text-dim)" strokeWidth="1.5" />
      <path d="M6.5 5.5v5M9.5 5.5v5" stroke="var(--text-dim)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
  return (
    <svg {...box}>
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--text-faint)" strokeWidth="1.5" />
    </svg>
  );
};

// Priority as Plane shows it: an icon on every card — a red alert for
// urgent, signal bars for normal.
const PriorityIcon = ({ level }) => isUrgent(level)
  ? <Prop icon={AlertCircle} tone="danger urgent" title="Priority: Urgent">Urgent</Prop>
  : <Prop icon={SignalMedium} title="Priority: Normal" />;

// Small bordered property chip, the building block of Plane's cards and rows.
const Prop = ({ icon: Icon, children, tone, title, onClick }) => (
  <span className={`pmy-prop ${tone || ""}`} title={title} onClick={onClick}>
    {Icon && <Icon size={12} />}{children}
  </span>
);

export const People = ({ task, users, size = 20 }) => {
  const a = memberById(users, task.assigneeId);
  const b = task.assignee2Id ? memberById(users, task.assignee2Id) : null;
  return (
    <span className="pmy-avatars">
      <Avatar member={a} size={size} />
      {b && <Avatar member={b} size={size} />}
    </span>
  );
};

// The property row shared by the board card and the list row.
export const TaskProps = ({ task, users, showProject, compact = false, hideChildren = false }) => {
  const overdue = isTaskOverdue(task);
  return (
    <>
      {showProject && task.projectName && <Prop icon={FolderKanban} title={task.projectName}><span className="pmy-ellipsis" style={{ maxWidth: 110 }}>{task.projectName}</span></Prop>}
      {!compact && <Prop title={STATUS_LABEL[task.status]}><StateIcon status={task.status} size={12} />{STATUS_LABEL[task.status]}</Prop>}
      {compact && ["blocked", "on_hold", "in_progress"].includes(task.status) && (
        <Prop tone={task.status === "blocked" ? "danger" : ""} title={STATUS_LABEL[task.status]}><StateIcon status={task.status} size={12} />{STATUS_LABEL[task.status]}</Prop>
      )}
      <PriorityIcon level={task.priority} />
      {task.due && (
        <Prop icon={CalendarClock} tone={overdue ? "danger" : ""} title={overdue ? "Overdue" : "Due date"}>
          {shortDate(task.due)}
        </Prop>
      )}
      {task.dueTime && <Prop icon={Clock}>{formatTimeRange(task.dueTime, task.endTime)}</Prop>}
      {!hideChildren && task.childCount > 0 && <Prop icon={Layers} title="Sub-tasks done">{task.childDoneCount}/{task.childCount}</Prop>}
      {(task.recurrence || task.recurrenceParentId) && <Prop icon={Repeat} title={task.recurrence ? describeRecurrence(task.recurrence) : "Part of a repeating activity"} />}
      {task.reminderCount > 0 && task.status !== "done" && <Prop icon={Bell} title={`${task.reminderCount} reminder${task.reminderCount === 1 ? "" : "s"} set`} />}
      {task.attachmentCount > 0 && <Prop icon={Paperclip}>{task.attachmentCount}</Prop>}
      {task.commentCount > 0 && <Prop icon={MessageSquare}>{task.commentCount}</Prop>}
    </>
  );
};

// The tick completes open work. Reopening asks for a reason, so it happens in
// the task dialog, not on the card.
const CompleteToggle = ({ task, canComplete, onComplete, size }) => (
  canComplete && task.status !== "done" ? (
    <button className="pmy-icon-btn" onClick={(e) => { e.stopPropagation(); onComplete(task.id); }} aria-label="Mark complete" title="Mark complete">
      <StateIcon status={task.status} size={size} />
    </button>
  ) : <StateIcon status={task.status} size={size} />
);

// Sub-tasks live inside their parent: ticked here or in the task dialog,
// never as cards of their own. The parent completes with the last one
// (server roll-up; the workspace shows it at once).
const SubtaskSummary = ({ subtasks, open, onToggle }) => {
  const done = subtasks.filter((c) => c.status === "done").length;
  return (
    <button type="button" className="pmy-subtask-summary" aria-expanded={open}
      onClick={(e) => { e.stopPropagation(); onToggle(); }} title={open ? "Hide sub-tasks" : "Show sub-tasks"}>
      <ChevronDown size={12} style={{ transform: open ? "none" : "rotate(-90deg)", transition: "transform .12s" }} />
      <Layers size={12} /> {done}/{subtasks.length} sub-tasks
      <span className="pmy-progress" aria-hidden><span style={{ width: `${Math.round((done / subtasks.length) * 100)}%` }} /></span>
    </button>
  );
};

const SubtaskChecklist = ({ subtasks, users, onOpen, onComplete, canCompleteTask, highlightId }) => (
  <div className="pmy-checklist" onClick={(e) => e.stopPropagation()}>
    {subtasks.map((c) => {
      const done = c.status === "done";
      const canTick = !done && canCompleteTask(c);
      const assignee = users.find((u) => u.id === c.assigneeId);
      return (
        <div key={c.id} className={`pmy-check-row ${highlightId && isAssignedTo(c, highlightId) ? "mine" : ""}`}>
          {canTick ? (
            <button type="button" className="pmy-icon-btn" onClick={() => onComplete(c.id)} aria-label={`Complete ${c.title}`} title="Mark complete">
              <StateIcon status={c.status} size={13} />
            </button>
          ) : (
            <span className="pmy-check-icon" title={done ? "Completed — open it to reopen" : "Only its assignee, or the project's PM or BA, can tick this"}>
              <StateIcon status={c.status} size={13} />
            </span>
          )}
          <button type="button" className={`pmy-check-title ${done ? "done" : ""}`} onClick={() => onOpen(c)} title="Open sub-task">{c.title}</button>
          {c.due && !done && <span className={`pmy-check-due ${isTaskOverdue(c) ? "danger" : ""}`}>{shortDate(c.due)}</span>}
          {assignee && <Avatar member={assignee} size={16} />}
        </div>
      );
    })}
  </div>
);

// A parent with open sub-tasks isn't ticked directly: it completes when they do.
export const parentTickBlocked = (subtasks) => subtasks.some((c) => c.status !== "done");

export const TaskCard = ({ task, users, onOpen, onComplete, canCompleteTask, showProject, parent, subtasks = [], expanded, onToggleExpand, highlightId }) => {
  const isDone = task.status === "done";
  const openSubs = subtasks.filter((c) => c.status !== "done").length;
  return (
    <div className="pmy-card tfh-stagger" onClick={() => onOpen(task)} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter") onOpen(task); }}>
      <div className="pmy-card-top">
        <span className="pmy-key">{taskKey(task)}</span>
        {parent && (
          <span className="pmy-parent" title={`Sub-task of ${parent.title}`}>
            <CornerDownRight size={11} /> {taskKey(parent) || parent.title}
          </span>
        )}
        <span style={{ marginLeft: "auto" }} />
        {openSubs > 0 && !isDone ? (
          <span title={`Completes when its ${openSubs} open sub-task${openSubs === 1 ? " is" : "s are"} done`}><StateIcon status={task.status} size={15} /></span>
        ) : (
          <CompleteToggle task={task} canComplete={canCompleteTask(task)} onComplete={onComplete} size={15} />
        )}
      </div>
      <div className={`pmy-card-title ${isDone ? "done" : ""}`}>
        {task.title}<ReminderTag from={task.reminderFrom} style={{ marginLeft: 6 }} />
      </div>
      <div className="pmy-props">
        <TaskProps task={task} users={users} showProject={showProject} compact hideChildren={subtasks.length > 0} />
        <span style={{ marginLeft: "auto" }} />
        <People task={task} users={users} />
      </div>
      {subtasks.length > 0 && <SubtaskSummary subtasks={subtasks} open={expanded} onToggle={onToggleExpand} />}
      {subtasks.length > 0 && expanded && (
        <SubtaskChecklist subtasks={subtasks} users={users} onOpen={onOpen} onComplete={onComplete} canCompleteTask={canCompleteTask} highlightId={highlightId} />
      )}
    </div>
  );
};

// One draggable card. The slot it leaves stays as a faint placeholder while
// the card itself rides in the DragOverlay.
const SortableTaskCard = ({ task, draggable, children }) => {
  // No transition: cards make room instantly instead of sliding.
  const { setNodeRef, attributes, listeners, transform, isDragging } = useSortable({
    id: task.id, disabled: !draggable, data: { type: "task", status: task.status }, transition: null,
  });
  return (
    <div
      ref={setNodeRef}
      className={`pmy-sortable ${isDragging ? "is-placeholder" : ""} ${draggable ? "can-drag" : ""}`}
      style={{ transform: CSS.Translate.toString(transform) }}
      {...attributes} {...listeners}
      aria-roledescription={draggable ? "draggable task" : undefined}
    >
      {children}
    </div>
  );
};

export const Column = ({ stage, tasks, users, onOpen, onAdd, onComplete, canCompleteTask, canCreate, showProject, tasksById, subtasksOf, isExpanded, toggleExpanded, highlightId, dnd }) => {
  // dnd = { canDrag(task), dropState: "ok" | "blocked" | null, blockedReason }
  const { setNodeRef, isOver } = useDroppable({ id: `col:${stage.id}`, disabled: !dnd, data: { type: "column", status: stage.id } });
  const ids = useMemo(() => tasks.map((t) => t.id), [tasks]);
  const dropClass = dnd?.dropState === "blocked" ? "drop-blocked" : dnd?.dropState === "ok" || (isOver && dnd?.dropState !== "blocked") ? "drop-ok" : "";
  return (
    <div className={`pmy-col ${dropClass}`} ref={setNodeRef}>
      <div className="pmy-col-head">
        <StateIcon status={stage.id} size={14} />
        <span className="pmy-col-title">{stage.label}</span>
        <span className="pmy-count">{tasks.length}</span>
        {canCreate && (
          <button className="pmy-icon-btn" style={{ marginLeft: "auto" }} onClick={() => onAdd(stage.id)} aria-label={`Add task to ${stage.label}`}>
            <Plus size={14} />
          </button>
        )}
      </div>
      <div className="pmy-col-body tfh-scrollbar-none">
        {dnd?.dropState === "blocked" && <div className="pmy-drop-note">{dnd.blockedReason}</div>}
        {tasks.length === 0 && dnd?.dropState !== "blocked" && (
          <div className="pmy-empty">{dnd?.dropState === "ok" ? "Drop here" : canCreate ? "Nothing here yet." : "Nothing here."}</div>
        )}
        <SortableContext id={`list:${stage.id}`} items={ids} strategy={verticalListSortingStrategy}>
          {tasks.map((t) => {
            const card = (
              <TaskCard
                task={t} users={users} onOpen={onOpen} onComplete={onComplete} canCompleteTask={canCompleteTask} showProject={showProject}
                parent={t.parentId ? tasksById.get(t.parentId) : null} subtasks={subtasksOf(t.id)}
                expanded={isExpanded(t)} onToggleExpand={() => toggleExpanded(t.id)} highlightId={highlightId}
              />
            );
            return dnd
              ? <SortableTaskCard key={t.id} task={t} draggable={dnd.canDrag(t)}>{card}</SortableTaskCard>
              : <React.Fragment key={t.id}>{card}</React.Fragment>;
          })}
        </SortableContext>
        {canCreate && (
          <button className="pmy-col-add" onClick={() => onAdd(stage.id)}><Plus size={13} /> New task</button>
        )}
      </div>
    </div>
  );
};

// Plane's List layout: one collapsible group per state, one dense row per task.
export const TaskListLayout = ({ tasks, users, onOpen, onAdd, onComplete, canCompleteTask, canCreate, showProject, tasksById, subtasksOf, isExpanded, toggleExpanded, highlightId }) => {
  const [closed, setClosed] = useState({});
  return (
    <div className="pmy-list">
      {STAGES.map((stage) => {
        const rows = tasks.filter((t) => t.status === stage.id);
        const isClosed = !!closed[stage.id];
        return (
          <section key={stage.id}>
            <div className="pmy-list-group" onClick={() => setClosed((c) => ({ ...c, [stage.id]: !c[stage.id] }))}>
              <ChevronDown size={14} style={{ transform: isClosed ? "rotate(-90deg)" : "none", transition: "transform .12s" }} />
              <StateIcon status={stage.id} size={14} />
              <span className="pmy-col-title">{stage.label}</span>
              <span className="pmy-count">{rows.length}</span>
              {canCreate && (
                <button className="pmy-icon-btn" style={{ marginLeft: "auto" }} onClick={(e) => { e.stopPropagation(); onAdd(stage.id); }} aria-label={`Add task to ${stage.label}`}>
                  <Plus size={14} />
                </button>
              )}
            </div>
            {!isClosed && rows.map((task) => {
              const parent = task.parentId ? tasksById.get(task.parentId) : null;
              const subtasks = subtasksOf(task.id);
              const open = isExpanded(task);
              return (
                <React.Fragment key={task.id}>
                  <div className="pmy-row" onClick={() => onOpen(task)} role="button" tabIndex={0}
                    onKeyDown={(e) => { if (e.key === "Enter") onOpen(task); }}>
                    {parentTickBlocked(subtasks) && task.status !== "done"
                      ? <span title="Completes when its sub-tasks are done"><StateIcon status={task.status} size={14} /></span>
                      : <CompleteToggle task={task} canComplete={canCompleteTask(task)} onComplete={onComplete} size={14} />}
                    <span className="pmy-key" style={{ minWidth: 58 }}>{taskKey(task)}</span>
                    {parent && <span className="pmy-parent"><CornerDownRight size={11} /> {taskKey(parent)}</span>}
                    <span className={`pmy-row-title ${task.status === "done" ? "done" : ""}`}>
                      {task.title}<ReminderTag from={task.reminderFrom} style={{ marginLeft: 6 }} />
                    </span>
                    <span className="pmy-row-props">
                      {subtasks.length > 0 && <SubtaskSummary subtasks={subtasks} open={open} onToggle={() => toggleExpanded(task.id)} />}
                      <TaskProps task={task} users={users} showProject={showProject} compact hideChildren={subtasks.length > 0} />
                      <People task={task} users={users} />
                    </span>
                  </div>
                  {subtasks.length > 0 && open && (
                    <div className="pmy-row-checklist">
                      <SubtaskChecklist subtasks={subtasks} users={users} onOpen={onOpen} onComplete={onComplete} canCompleteTask={canCompleteTask} highlightId={highlightId} />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
            {!isClosed && rows.length === 0 && <div className="pmy-row empty">No tasks</div>}
          </section>
        );
      })}
    </div>
  );
};
