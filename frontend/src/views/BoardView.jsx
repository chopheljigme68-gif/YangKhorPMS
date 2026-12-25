// Board with drag and drop.
import { useCallback, useMemo, useState } from "react";
import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, MeasuringStrategy, PointerSensor, TouchSensor, useSensor,
  useSensors,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { ClipboardList, Kanban, List as ListIcon, Plus, Search, X } from "lucide-react";
import { assignable, canCreateProject, canPlanProject, isPlanner } from "../roles.js";
import { isUrgent, STAGES, STATUS_LABEL } from "../lib/constants.js";
import { dueMeta } from "../lib/dates.js";
import { isAssignedTo } from "../lib/tasks.js";
import { DateField } from "../components/DateField.jsx";
import { Column, parentTickBlocked, TaskCard, TaskListLayout } from "../components/task/TaskCard.jsx";
import { BoardFilesPanel } from "../components/ProjectFiles.jsx";

/* ------------------------------------------------------------------ */
/* Board view                                                            */
/* ------------------------------------------------------------------ */
export const NewProjectButton = ({ onCreateProject, compact = false }) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [deadline, setDeadline] = useState("");
  const [creating, setCreating] = useState(false);

  const close = () => { setOpen(false); setName(""); setDescription(""); setDeadline(""); };

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      await onCreateProject(name.trim(), description.trim(), deadline || null);
      close();
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <button className="tfh-btn tfh-btn-ghost" onClick={() => setOpen(true)} style={compact ? undefined : { width: "100%", justifyContent: "flex-start" }}>
        <Plus size={14} /> New project
      </button>

      {open && (
        <div className="tfh-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <form onSubmit={submit} className="tfh-card tfh-modal-card" style={{ width: "100%", maxWidth: 420, padding: 22 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <span className="tfh-display" style={{ fontSize: 19, fontWeight: 600 }}>New project</span>
              <button type="button" className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={close} aria-label="Close"><X size={16} /></button>
            </div>

            <label className="tfh-label" htmlFor="np-name">Project name</label>
            <input
              id="np-name" autoFocus className="tfh-input" style={{ marginBottom: 14 }} placeholder="e.g. Q4 Export Readiness"
              value={name} onChange={(e) => setName(e.target.value)}
            />

            <label className="tfh-label" htmlFor="np-desc">Description <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(optional)</span></label>
            <textarea
              id="np-desc" className="tfh-input" rows={3} style={{ resize: "vertical", marginBottom: 14 }} placeholder="What's this project about?"
              value={description} onChange={(e) => setDescription(e.target.value)}
            />

            <label className="tfh-label" htmlFor="np-deadline">Deadline <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(optional)</span></label>
            <DateField id="np-deadline" style={{ marginBottom: 20 }} value={deadline} onChange={setDeadline} ariaLabel="Project deadline" />

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 16 }}>
              <button type="button" className="tfh-btn" onClick={close} disabled={creating}>Cancel</button>
              <button className="tfh-btn tfh-btn-accent" disabled={creating || !name.trim()}>{creating ? "Creating…" : "Create project"}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};

// `mine` turns it into My Tasks: everything assigned to the viewer, across projects.
// Asks why completed work is going back, when a card is dragged out of Completed.
const ReopenReasonDialog = ({ task, toStatus, onConfirm, onCancel }) => {
  const [reason, setReason] = useState("");
  return (
    <div className="tfh-modal-backdrop" onClick={onCancel} style={{ zIndex: 80 }}>
      <form className="tfh-card tfh-modal-card" style={{ width: "100%", maxWidth: 420, padding: 20 }} role="dialog" aria-label="Reopen task"
        onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (reason.trim()) onConfirm(reason.trim()); }}>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Reopen "{task.title}"?</div>
        <div style={{ fontSize: 12.5, color: "var(--text-dim)", marginBottom: 12 }}>
          It moves to {STATUS_LABEL[toStatus]}. The reason goes on its history and the assignee is told.
        </div>
        <textarea className="tfh-input" rows={3} autoFocus maxLength={500} placeholder="What still needs doing?" value={reason}
          onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }} aria-label="Reason for reopening" />
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
          <button type="button" className="tfh-btn" onClick={onCancel}>Cancel</button>
          <button className="tfh-btn tfh-btn-accent" disabled={!reason.trim()}>Reopen</button>
        </div>
      </form>
    </div>
  );
};

// Board cards are sorted by their shared board order; cards never placed by
// hand follow, latest due date first.
const byBoardOrder = (a, b) => {
  const pa = a.boardPosition ?? Infinity;
  const pb = b.boardPosition ?? Infinity;
  if (pa !== pb) return pa < pb ? -1 : 1;
  return `${b.due || "0000"} ${b.dueTime || "00:00"}`.localeCompare(`${a.due || "0000"} ${a.dueTime || "00:00"}`);
};

// A board position for one card dropped at its index in `ids`, between its
// neighbours' positions. Unplaced cards (null) sort after placed ones, so a
// card dropped among unplaced ones can't be pinned there: null keeps it with
// them, by due date.
const slotPosition = (ids, id, tasksById) => {
  const i = ids.indexOf(id);
  const prev = i > 0 ? tasksById.get(ids[i - 1])?.boardPosition ?? null : undefined;
  const next = i < ids.length - 1 ? tasksById.get(ids[i + 1])?.boardPosition ?? null : undefined;
  if (prev != null && next != null) return (prev + next) / 2;
  if (prev != null) return prev + 1;
  if (next != null) return next - 1;
  return prev === undefined ? 0 : null;
};

// Which column and slot the dragged card is over. The column comes from the
// pointer's x alone, so the empty space under a short column, the gap between
// columns and the column header all count as that column; nothing ever falls
// through to a card in another column (that is what made cards ping-pong).
// Within the column, the card whose middle is nearest the pointer wins.
const boardCollision = (args) => {
  const { pointerCoordinates: pt, droppableContainers, droppableRects } = args;
  if (!pt) return closestCorners(args); // keyboard dragging
  let column = null;
  let best = Infinity;
  for (const c of droppableContainers) {
    if (!String(c.id).startsWith("col:")) continue;
    const r = droppableRects.get(c.id);
    if (!r) continue;
    const d = pt.x < r.left ? r.left - pt.x : pt.x > r.right ? pt.x - r.right : 0;
    if (d < best) { best = d; column = c; }
  }
  if (!column) return [];
  const status = column.data.current?.status;
  let card = null;
  best = Infinity;
  for (const c of droppableContainers) {
    if (c.data.current?.sortable?.containerId !== `list:${status}`) continue;
    const r = droppableRects.get(c.id);
    if (!r) continue;
    const d = Math.abs(pt.y - (r.top + r.height / 2));
    if (d < best) { best = d; card = c; }
  }
  const hit = card || column;
  return [{ id: hit.id, data: { droppableContainer: hit, value: best } }];
};

export const BoardView = ({ tasks, users, projects, onOpen, onComplete, onMove, onDragActive, onAdd, onBulkAdd, onCreateProject, search, setSearch, priorityFilter, setPriorityFilter, assigneeFilter, setAssigneeFilter, statusFilter, setStatusFilter, projectFilter, setProjectFilter, viewer, workspaceId, onOpenFiles, mine = false }) => {
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const canCompleteTask = useCallback(
    (t) => canPlanProject(viewer, projectsById.get(t.projectId)) || isAssignedTo(t, viewer.id),
    [viewer, projectsById]
  );
  const planner = isPlanner(viewer.role);
  // A real project id — not "all", not a stale id for a project that's been
  // deleted since.
  const showFiles = !mine && projectFilter && projectFilter !== "all" && projects.some((p) => p.id === projectFilter);
  const tasksById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  // Sub-tasks are shown inside their parent's card, never as cards of their own.
  const childrenByParent = useMemo(() => {
    const map = new Map();
    for (const t of tasks) {
      if (!t.parentId || !tasksById.has(t.parentId)) continue;
      if (!map.has(t.parentId)) map.set(t.parentId, []);
      map.get(t.parentId).push(t);
    }
    for (const list of map.values()) list.sort((a, b) => (a.sequenceId || 0) - (b.sequenceId || 0));
    return map;
  }, [tasks, tasksById]);
  const subtasksOf = useCallback((id) => childrenByParent.get(id) || [], [childrenByParent]);
  // Person, search, urgency and overdue filters look through a parent to its
  // sub-tasks, so whoever owns only a sub-task still finds it (in its parent).
  const inFamily = (t, pred) => pred(t) || subtasksOf(t.id).some(pred);
  const q = search.toLowerCase();
  const isOverdueOpen = (x) => x.status !== "done" && dueMeta(x.due, x.status).label.includes("overdue");
  const filtered = tasks
    .filter((t) => !t.parentId || !tasksById.has(t.parentId))
    .filter((t) => {
      if (mine && !inFamily(t, (x) => isAssignedTo(x, viewer.id))) return false;
      if (search && !inFamily(t, (x) => x.title.toLowerCase().includes(q))) return false;
      if (priorityFilter === "urgent" && !inFamily(t, (x) => isUrgent(x.priority))) return false;
      if (!mine && assigneeFilter !== "all" && !inFamily(t, (x) => x.assigneeId === assigneeFilter)) return false;
      if (projectFilter !== "all" && t.projectId !== projectFilter) return false;
      if (statusFilter === "active" && t.status === "done") return false;
      if (statusFilter === "shipped" && t.status !== "done") return false;
      if (statusFilter === "overdue" && !inFamily(t, isOverdueOpen)) return false;
      return true;
    })
    .sort(byBoardOrder);

  const STATUS_QUICK_FILTERS = [
    { id: "all", label: "All" },
    { id: "active", label: "Active" },
    { id: "shipped", label: "Shipped" },
    { id: "overdue", label: "Overdue" },
  ];

  const showProject = projectFilter === "all";
  const hasProjects = projects.length > 0;
  const canCreate = planner && hasProjects && !mine;
  // Whose sub-tasks to highlight, and which checklists start open: in My
  // Tasks, a parent that's here only because of my sub-task opens by itself.
  const highlightId = mine ? viewer.id : assigneeFilter !== "all" ? assigneeFilter : null;
  const [toggled, setToggled] = useState(() => new Set());
  const toggleExpanded = useCallback((id) => setToggled((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const isExpanded = useCallback(
    (t) => toggled.has(t.id) !== Boolean(highlightId && !isAssignedTo(t, highlightId) && subtasksOf(t.id).some((c) => isAssignedTo(c, highlightId))),
    [toggled, highlightId, subtasksOf]
  );
  const familyProps = { subtasksOf, isExpanded, toggleExpanded, highlightId };

  /* ---- drag and drop (board layout) ---- */
  // Status moves: whoever may complete the card (its PM/BA or assignee).
  // Order within a column is shared, so it's saved for planners only, and
  // not from My Tasks (a personal view of the shared board).
  const canReorder = planner && !mine;
  const canDrag = useCallback((t) => canCompleteTask(t), [canCompleteTask]);
  const dropBlockReason = (task, status) => {
    if (!task || status === task.status) return null;
    if (task.status === "done" && !canPlanProject(viewer, projectsById.get(task.projectId))) return "Only its PM or BA can reopen completed work";
    if (status === "done" && parentTickBlocked(subtasksOf(task.id))) return "Finish its sub-tasks first";
    return null;
  };
  const baseColumns = Object.fromEntries(STAGES.map((st) => [st.id, filtered.filter((t) => t.status === st.id).map((t) => t.id)]));
  const [dragCols, setDragCols] = useState(null); // live column contents while dragging
  const [activeId, setActiveId] = useState(null);
  const [overStatus, setOverStatus] = useState(null);
  const [pendingReopen, setPendingReopen] = useState(null);
  const columns = dragCols || baseColumns;
  const columnOf = (id, cols = columns) => (String(id).startsWith("col:") ? String(id).slice(4) : Object.keys(cols).find((k) => cols[k].includes(id)));
  const activeTask = activeId ? tasksById.get(activeId) : null;

  const sensors = useSensors(
    // A small move starts a drag, so a click still opens the card.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // Press and hold on touch, so the page still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space"] } })
  );
  const resetDrag = () => { setDragCols(null); setActiveId(null); setOverStatus(null); onDragActive?.(false); };

  const onDragStart = ({ active }) => {
    onDragActive?.(true);
    setActiveId(active.id);
    setDragCols(baseColumns);
    setOverStatus(columnOf(active.id, baseColumns));
  };
  // Cards move between columns while dragging, so the drop is what you see.
  const onDragOver = ({ active, over }) => {
    // Over its own placeholder: the card is already where the pointer is.
    if (!over || over.id === active.id) return;
    const task = tasksById.get(active.id);
    const to = columnOf(over.id);
    if (!task || !to) return;
    setOverStatus(to);
    const blocked = dropBlockReason(task, to);
    // Computed from the latest columns, not this render's: several drag
    // events can arrive before React renders, and a stale "from" would put
    // the card in two columns at once.
    setDragCols((cols) => {
      if (!cols) return cols;
      const from = columnOf(active.id, cols);
      if (!from) return cols;
      if (blocked) {
        // A column that refuses the card: its placeholder goes back home.
        if (from === task.status) return cols;
        return { ...cols, [from]: cols[from].filter((id) => id !== active.id), [task.status]: baseColumns[task.status] };
      }
      if (from === to) return cols;
      const source = cols[from].filter((id) => id !== active.id);
      const target = [...cols[to]];
      const overIndex = String(over.id).startsWith("col:") ? target.length : target.indexOf(over.id);
      const t = active.rect.current.translated;
      const below = over.rect && t && t.top + t.height / 2 > over.rect.top + over.rect.height / 2;
      target.splice(overIndex < 0 ? target.length : overIndex + (below ? 1 : 0), 0, active.id);
      return { ...cols, [from]: source, [to]: target };
    });
  };
  const onDragEnd = ({ active, over }) => {
    const task = tasksById.get(active.id);
    const startStatus = task?.status;
    const to = over ? columnOf(over.id) : null;
    if (!task || !to || dropBlockReason(task, to)) { resetDrag(); return; }
    let ids = [...columns[to]];
    if (over && !String(over.id).startsWith("col:") && over.id !== active.id) {
      const oldIndex = ids.indexOf(active.id);
      const newIndex = ids.indexOf(over.id);
      if (oldIndex !== -1 && newIndex !== -1) ids = arrayMove(ids, oldIndex, newIndex);
    }
    const orderChanged = ids.join() !== baseColumns[to].join();
    const order = canReorder && orderChanged ? ids : null;
    if (to === startStatus && !order) { resetDrag(); return; }
    // Without the right to reorder the column, the moved card alone keeps the
    // slot it was dropped in.
    const position = !order && to !== startStatus ? slotPosition(ids, active.id, tasksById) : undefined;
    const move = { order, position };
    if (startStatus === "done" && to !== "done") {
      setDragCols((cols) => ({ ...cols, [to]: ids }));
      setActiveId(null); setOverStatus(null);
      setPendingReopen({ task, to, move });
      return;
    }
    onMove(task, to, move); // updates the board in this same render, then saves
    resetDrag();
  };

  const dndFor = (status) => (layout === "board" ? {
    canDrag,
    dropState: !activeTask || overStatus !== status ? null : dropBlockReason(activeTask, status) ? "blocked" : status !== activeTask.status ? "ok" : null,
    blockedReason: activeTask ? dropBlockReason(activeTask, status) : null,
  } : null);
  const columnTasks = (status) => columns[status].map((id) => tasksById.get(id)).filter(Boolean)
    .map((t) => (dragCols && t.status !== status ? { ...t, status } : t));

  // Board or List, remembered per browser like Plane's layout switch.
  const [layout, setLayoutState] = useState(() => {
    try { return localStorage.getItem("pmyangkhor.board.layout") === "list" ? "list" : "board"; } catch { return "board"; }
  });
  const setLayout = (v) => { setLayoutState(v); try { localStorage.setItem("pmyangkhor.board.layout", v); } catch { /* private mode */ } };

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 14, height: "100%" }}>
      {statusFilter !== "all" && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--accent)", background: "var(--accent-soft)", padding: "8px 12px", borderRadius: 10, width: "fit-content" }}>
          Showing: {STATUS_QUICK_FILTERS.find((f) => f.id === statusFilter)?.label}
          <button onClick={() => setStatusFilter("all")} className="tfh-btn tfh-btn-ghost" style={{ padding: 2 }} aria-label="Clear filter"><X size={12} /></button>
        </div>
      )}
      <div className="pmy-toolbar">
        <div style={{ position: "relative", flex: "1 1 200px", maxWidth: 280 }}>
          <Search size={14} color="var(--text-faint)" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)" }} />
          <input className="tfh-input" style={{ paddingLeft: 32 }} placeholder="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="tfh-input" style={{ width: "auto" }} value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
          <option value="all">All projects</option>
          {projects.filter((p) => !p.completedAt).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {projects.some((p) => p.completedAt) && (
            <optgroup label="Completed Projects">
              {projects.filter((p) => p.completedAt).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </optgroup>
          )}
        </select>
        {!mine && canCreateProject(viewer.role) && <NewProjectButton onCreateProject={onCreateProject} compact />}
        <select className="tfh-input" style={{ width: "auto" }} value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
          <option value="all">All tasks</option>
          <option value="urgent">Urgent only</option>
        </select>
        {!mine && (
          <select className="tfh-input" style={{ width: "auto" }} value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
            <option value="all">Everyone</option>
            {assignable(users).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          <div className="pmy-seg" role="radiogroup" aria-label="Layout">
            <button role="radio" aria-checked={layout === "list"} className={layout === "list" ? "on" : ""} onClick={() => setLayout("list")} title="List layout"><ListIcon size={14} /></button>
            <button role="radio" aria-checked={layout === "board"} className={layout === "board" ? "on" : ""} onClick={() => setLayout("board")} title="Board layout"><Kanban size={14} /></button>
          </div>
          {canCreate && <button className="tfh-btn tfh-btn-ghost" onClick={onBulkAdd}><ClipboardList size={14} /> Bulk add</button>}
          {canCreate && <button className="tfh-btn tfh-btn-accent" onClick={() => onAdd("todo")}><Plus size={14} /> New task</button>}
          {planner && !hasProjects && <span style={{ fontSize: 12, color: "var(--text-faint)" }}>Create a project first to add tasks.</span>}
        </div>
      </div>

      {layout === "list" ? (
        <TaskListLayout
          tasks={filtered} users={users} canCompleteTask={canCompleteTask} canCreate={canCreate} showProject={showProject}
          onOpen={onOpen} onAdd={onAdd} onComplete={onComplete} tasksById={tasksById} {...familyProps}
        />
      ) : (
      <DndContext
        sensors={sensors} collisionDetection={boardCollision}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={resetDrag}
        accessibility={{
          screenReaderInstructions: { draggable: "Press space to pick up a task, arrow keys to move it, space to drop, escape to cancel." },
        }}
      >
      <div
        className={`tfh-board-grid ${activeId ? "is-dragging" : ""}`}
        style={{
          display: "grid",
          gridTemplateColumns: showFiles ? `repeat(${STAGES.length}, minmax(230px,1fr)) minmax(220px, 0.8fr)` : `repeat(${STAGES.length}, minmax(230px,1fr))`,
          gap: 12, flex: 1, overflowX: "auto", paddingBottom: 4, alignItems: "start",
        }}
      >
        {STAGES.map((stage) => (
          <Column
            key={stage.id} stage={stage} users={users} canCompleteTask={canCompleteTask} canCreate={canCreate} showProject={showProject}
            tasks={columnTasks(stage.id)} tasksById={tasksById}
            onOpen={onOpen} onAdd={onAdd} onComplete={onComplete} {...familyProps} dnd={dndFor(stage.id)}
          />
        ))}
        {showFiles && (
          <BoardFilesPanel
            workspaceId={workspaceId} projectId={projectFilter}
            projectName={projects.find((p) => p.id === projectFilter)?.name}
            onOpenFiles={onOpenFiles}
          />
        )}
      </div>
      {/* The card under the pointer. No drop animation: on release it's in its slot at once. */}
      <DragOverlay dropAnimation={null}>
        {activeTask ? (
          <div className="pmy-drag-overlay">
            <TaskCard
              task={{ ...activeTask, status: overStatus && !dropBlockReason(activeTask, overStatus) ? overStatus : activeTask.status }}
              users={users} onOpen={() => {}} onComplete={() => {}} canCompleteTask={() => false} showProject={showProject}
              parent={activeTask.parentId ? tasksById.get(activeTask.parentId) : null} subtasks={subtasksOf(activeTask.id)}
              expanded={false} onToggleExpand={() => {}}
            />
          </div>
        ) : null}
      </DragOverlay>
      </DndContext>
      )}
      {pendingReopen && (
        <ReopenReasonDialog
          task={pendingReopen.task} toStatus={pendingReopen.to}
          onCancel={() => { setPendingReopen(null); resetDrag(); }}
          onConfirm={(reason) => {
            onMove(pendingReopen.task, pendingReopen.to, { ...pendingReopen.move, reopenReason: reason });
            setPendingReopen(null); resetDrag();
          }}
        />
      )}
    </div>
  );
};
