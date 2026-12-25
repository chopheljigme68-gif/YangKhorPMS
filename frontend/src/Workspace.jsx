// The signed-in app shell: sidebar, header, views.
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, LayoutDashboard, LogOut, PanelLeft, Plus, SquarePen } from "lucide-react";
import { api } from "./api.js";
import { useAuth } from "./context/AuthContext.jsx";
import { useProject } from "./context/ProjectContext.jsx";
import { useWorkspace } from "./context/WorkspaceContext.jsx";
import { assignable, canCreateProject, canPlanProject, isPlanner, seesFinance, seesPaymentStatus } from "./roles.js";
import { connectSocket, getSocket } from "./socket.js";
import { NAV, navFor, TOP_NAV_IDS, WORKSPACE_VIEWS } from "./lib/constants.js";
import { isAssignedTo } from "./lib/tasks.js";
import { invalidateAvatarCache, Logo, LogoLoader, Spinner, ViewerContext } from "./components/common.jsx";
import { remindersKey, reminderToRow, rowsToReminders } from "./components/task/Reminders.jsx";
import { emptyDraft, TaskDialog } from "./components/task/TaskDialog.jsx";
import { BulkAddModal } from "./components/BulkAddModal.jsx";
import { GlobalSearch } from "./components/GlobalSearch.jsx";
import { EditProfileModal } from "./components/EditProfileModal.jsx";
import { ThemeMenu } from "./components/header/ThemeMenu.jsx";
import { AccountMenu } from "./components/header/AccountMenu.jsx";
import { NotificationBell } from "./components/header/NotificationBell.jsx";
import { ActivityDetailModal } from "./views/dashboard/agenda.jsx";
import { ProjectDetailsModal } from "./views/milestones/parts.jsx";
import { CreateWorkspaceScreen, WorkspaceSwitcher } from "./components/sidebar/WorkspaceSwitcher.jsx";
import {
  clampSidebarWidth, CreateProjectScreen, ProjectsSidebarList, SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_WIDTH_KEY,
} from "./components/sidebar/ProjectsSidebar.jsx";

// Each screen is its own chunk, loaded the first time it's opened, so
// signing in doesn't download every screen (and charting library) up
// front. Once the app is idle the rest are fetched in the background, so
// switching screens stays instant.
const VIEW_LOADERS = {
  DashboardView: () => import("./views/dashboard/DashboardView.jsx"),
  BoardView: () => import("./views/BoardView.jsx"),
  TeamView: () => import("./views/team/TeamView.jsx"),
  ActivityLogView: () => import("./views/ActivityLogView.jsx"),
  TendersView: () => import("./views/TendersView.jsx"),
  LifecycleView: () => import("./views/LifecycleView.jsx"),
  CalendarView: () => import("./views/CalendarView.jsx"),
  DocumentsView: () => import("./views/DocumentsView.jsx"),
  GanttView: () => import("./views/GanttView.jsx"),
  MilestonesView: () => import("./views/milestones/MilestonesView.jsx"),
  AdminPanelView: () => import("./views/admin/AdminPanelView.jsx"),
  SuperAdminView: () => import("./views/SuperAdminView.jsx"),
  PaymentsView: () => import("./views/PaymentsView.jsx"),
  ExecutiveDashboard: () => import("./views/ExecutiveDashboard.jsx"),
};
const lazyView = (name) => lazy(() => VIEW_LOADERS[name]().then((m) => ({ default: m[name] })));
const DashboardView = lazyView("DashboardView");
const BoardView = lazyView("BoardView");
const TeamView = lazyView("TeamView");
const ActivityLogView = lazyView("ActivityLogView");
const TendersView = lazyView("TendersView");
const LifecycleView = lazyView("LifecycleView");
const CalendarView = lazyView("CalendarView");
const DocumentsView = lazyView("DocumentsView");
const GanttView = lazyView("GanttView");
const MilestonesView = lazyView("MilestonesView");
const AdminPanelView = lazyView("AdminPanelView");
const SuperAdminView = lazyView("SuperAdminView");
const PaymentsView = lazyView("PaymentsView");
const ExecutiveDashboard = lazyView("ExecutiveDashboard");
const prefetchViews = () => Object.values(VIEW_LOADERS).forEach((load) => load().catch(() => { /* retried on open */ }));

const ViewLoading = () => (
  <div className="pmy-view-loading" role="status" aria-label="Loading"><Spinner /></div>
);

export function Workspace() {
  const { user, logout, setUser } = useAuth();
  const { current, currentId, loading: workspaceLoading, refresh: refreshWorkspaces, switchTo: switchWorkspace } = useWorkspace();
  const { projects, current: currentProject, currentId: projectId, loading: projectsLoading, create: createProject, refresh: refreshProjects, switchTo: switchProject } = useProject();

  const [tasks, setTasks] = useState([]);
  const [users, setUsers] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setViewRaw] = useState(() => localStorage.getItem("tfh_view") || "dashboard");
  const setView = (v) => { setViewRaw(v); localStorage.setItem("tfh_view", v); };
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [permission, setPermission] = useState(typeof Notification !== "undefined" ? Notification.permission : "denied");

  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [projectFilter, setProjectFilter] = useState(projectId || "all");
  // Fetch the other screens in the background once the app is idle.
  useEffect(() => {
    const whenIdle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500));
    const cancel = window.cancelIdleCallback || clearTimeout;
    const id = whenIdle(prefetchViews);
    return () => cancel(id);
  }, []);

  useEffect(() => {
    if (projectId && projectId !== projectFilter) setProjectFilter(projectId);
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [myTasksProject, setMyTasksProject] = useState("all");
  const [draft, setDraft] = useState(null);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const stored = parseInt(localStorage.getItem(SIDEBAR_WIDTH_KEY), 10);
      return Number.isFinite(stored) ? clampSidebarWidth(stored) : SIDEBAR_DEFAULT_WIDTH;
    } catch { return SIDEBAR_DEFAULT_WIDTH; }
  });
  const [resizing, setResizing] = useState(false);

  const setSidebarWidthPersisted = (next) => {
    const width = clampSidebarWidth(next);
    setSidebarWidth(width);
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width)); } catch { /* private mode — in-memory only */ }
  };

  const startResize = (e) => {
    e.preventDefault();
    setResizing(true);
    const onMove = (ev) => setSidebarWidth(clampSidebarWidth(ev.clientX));
    const onUp = (ev) => {
      setResizing(false);
      setSidebarWidthPersisted(ev.clientX);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      // Text selection is disabled during the drag (see .tfh-resizing) —
      // without it the whole page highlights as you sweep across it.
      document.body.classList.remove("tfh-resizing");
    };
    document.body.classList.add("tfh-resizing");
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const [searchActivity, setSearchActivity] = useState(null);
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  // The project whose details (name, dates, description) are open for editing.
  const [editingProject, setEditingProject] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [uploadPhase, setUploadPhase] = useState(false);

  // A Super Admin opening a workspace they aren't a member of acts as its
  // admin (the server grants the same) — they just aren't on its roster.
  const currentUser = useMemo(
    // Until the roster loads, the role comes from the workspace list.
    () => users.find((u) => u.id === user.id) || { ...user, role: current?.role || "member", superAdminAccess: Boolean(current?.superAdminAccess) },
    [users, user, current?.role, current?.superAdminAccess]
  );
  const role = currentUser.role;
  const isAdmin = role === "admin";
  const isExec = role === "executive";
  // Workspace-level planner: may create and assign work (in their projects).
  const canManage = isPlanner(role);
  const canStartProject = canCreateProject(role);
  const plannableProjects = useMemo(
    () => projects.filter((p) => p.name !== "General" && !p.completedAt && canPlanProject(currentUser, p)),
    [projects, currentUser]
  );
  const [loadError, setLoadError] = useState("");
  // What the user has changed but the server hasn't stored yet, by task id:
  // id -> { value, token }. Every refetch and every server reply is laid
  // under these, so the board always shows the user's latest move. Only the
  // save that wrote an entry may clear it (matching token): an older reply
  // landing late can't wipe a newer move.
  const pendingStatus = useRef(new Map());
  const pendingPosition = useRef(new Map());
  const pendingSeq = useRef(0);
  const setPending = (map, id, value) => { const token = ++pendingSeq.current; map.current.set(id, { value, token }); return token; };
  const clearPending = (map, id, token) => { if (map.current.get(id)?.token === token) map.current.delete(id); };
  const overlayPending = (t) => {
    const st = pendingStatus.current.get(t.id);
    const pos = pendingPosition.current.get(t.id);
    return !st && !pos ? t
      : { ...t, ...(st ? { status: st.value } : {}), ...(pos ? { boardPosition: pos.value } : {}) };
  };
  // Saves for one task go to the server one after another, in the order the
  // user made them; in parallel they could be stored out of order.
  const saveQueue = useRef(new Map());
  const enqueueSave = (key, run) => {
    const prev = saveQueue.current.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(run);
    saveQueue.current.set(key, next);
    next.catch(() => {}).finally(() => { if (saveQueue.current.get(key) === next) saveQueue.current.delete(key); });
    return next;
  };
  // While a card is being dragged the board holds still: refetches wait and
  // run once, when the drag ends.
  const boardDragging = useRef(false);
  const refetchWaiting = useRef(false);
  const fetchSeq = useRef(0);
  const refreshTasks = useCallback(async () => {
    if (isExec || !currentId) return;
    if (boardDragging.current) { refetchWaiting.current = true; return; }
    const seq = ++fetchSeq.current;
    const { tasks: fresh } = await api.getAllTasks(currentId);
    if (seq !== fetchSeq.current) return; // a newer refetch is already on its way
    if (boardDragging.current) { refetchWaiting.current = true; return; }
    setTasks(pendingStatus.current.size || pendingPosition.current.size ? fresh.map(overlayPending) : fresh);
  }, [isExec, currentId]);
  const refreshTasksRef = useRef(refreshTasks);
  refreshTasksRef.current = refreshTasks;
  // Status change with an immediate local update. Throws the server's
  // message (e.g. open sub-tasks) after putting the old status back.
  const setTaskStatus = async (task, status, extra = {}) => {
    // Ticking the last open sub-task completes its parent: the server rolls
    // it up; show it at once instead of on the next refetch.
    const parent = task.parentId ? tasks.find((t) => t.id === task.parentId) : null;
    const completesParent = status === "done" && parent && parent.status !== "done"
      && tasks.every((t) => t.parentId !== parent.id || t.id === task.id || t.status === "done");
    const before = new Map([[task.id, task.status]]);
    if (completesParent) before.set(parent.id, parent.status);
    const tokens = new Map([...before.keys()].map((id) => [id, setPending(pendingStatus, id, id === task.id ? status : "done")]));
    setTasks((prev) => prev.map((t) => (before.has(t.id) ? overlayPending(t) : t)));
    const settle = () => { for (const [id, token] of tokens) clearPending(pendingStatus, id, token); };
    try {
      const { task: saved } = await enqueueSave(task.id, () => api.updateTask(currentId, task.projectId, task.id, { status, ...extra }));
      settle();
      setTasks((prev) => prev.map((t) => (t.id === saved.id ? overlayPending({ ...t, ...saved }) : t)));
      return saved;
    } catch (err) {
      const latest = pendingStatus.current.get(task.id)?.token === tokens.get(task.id);
      settle();
      // Undo only if nothing newer was done to the card meanwhile.
      if (latest) setTasks((prev) => prev.map((t) => (before.has(t.id) ? overlayPending({ ...t, status: before.get(t.id) }) : t)));
      throw err;
    } finally {
      // Roll-ups (a parent completing) arrive with the next refetch.
      refreshTasksRef.current();
    }
  };
  const loadAll = async (workspaceId) => {
    setLoading(true);
    setLoadError("");
    try {
      // Executives get the portfolio dashboard, not task lists (BRD section 3).
      const [membersRes, notifRes, tasksRes] = await Promise.all([
        api.getMembers(workspaceId), api.getNotifications(), isExec ? { tasks: [] } : api.getAllTasks(workspaceId),
      ]);
      setUsers(membersRes.members);
      setNotifications(notifRes.notifications);
      setTasks(tasksRes.tasks);
      setLoading(false);
    } catch (err) {
      setLoadError(err.message || "Couldn't load the workspace.");
    }
  };

  useEffect(() => {
    if (currentId && !projectsLoading) loadAll(currentId);
  }, [currentId, projectsLoading, isExec]); // eslint-disable-line react-hooks/exhaustive-deps
  // Land on a view this role has (CEO/CTO: the portfolio).
  const navIds = navFor(role, user.isPlatformAdmin).map((n) => n.id);
  const homeView = isExec ? "executive" : "dashboard";
  const viewAllowed = navIds.includes(view) && (projectId || WORKSPACE_VIEWS.includes(view));
  // Render the corrected view right away, so a stored view this role can't
  // use never mounts (and never fires requests the server would refuse).
  const shownView = viewAllowed ? view : homeView;
  useEffect(() => {
    if (!loading && !viewAllowed) setView(homeView);
  }, [viewAllowed, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Realtime: socket listeners, scoped to the workspace currently being viewed
  useEffect(() => {
    const socket = connectSocket() || getSocket();
    if (!socket || !currentId) return;

    const onNotification = (notif) => {
      setNotifications((prev) => [notif, ...prev]);
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        const isReminder = notif.type === "reminder";
        try {
          const popup = new Notification(isReminder ? "PM-Yangkhor reminder" : "PM-Yangkhor", {
            body: isReminder ? notif.message.replace(/^Reminder: /, "") : notif.message,
            icon: "/logo.png",
            // One pop-up per reminder even if several tabs are open, and a
            // reminder stays on screen until dealt with, as a calendar's does.
            tag: `pmyangkhor-${notif.id}`,
            requireInteraction: isReminder,
          });
          // Clicking it brings PM-Yangkhor forward and opens the task.
          popup.onclick = () => {
            window.focus();
            if (notif.taskId) openEditByIdRef.current?.(notif.taskId);
            popup.close();
          };
        } catch { /* some browsers only allow pop-ups from a service worker; the bell still has it */ }
      }
    };
    const onTaskChanged = (payload) => {
      if (isExec || (payload?.workspaceId && payload.workspaceId !== currentId)) return;
      refreshTasksRef.current();
    };
    const onLeadChanged = (payload) => {
      if (payload?.workspaceId && payload.workspaceId !== currentId) return;
      api.getMembers(currentId).then((r) => setUsers(r.members));
    };
    const onMembersChanged = (payload) => {
      if (payload?.workspaceId && payload.workspaceId !== currentId) return;
      api.getMembers(currentId).then((r) => setUsers(r.members));
    };

    socket.on("notification:new", onNotification);
    socket.on("task:changed", onTaskChanged);
    socket.on("lead:changed", onLeadChanged);
    socket.on("members:changed", onMembersChanged);

    return () => {
      socket.off("notification:new", onNotification);
      socket.off("task:changed", onTaskChanged);
      socket.off("lead:changed", onLeadChanged);
      socket.off("members:changed", onMembersChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, currentId, projectId, canManage]);

  const requestPermission = async () => {
    if (typeof Notification === "undefined") return;
    const result = await Notification.requestPermission();
    setPermission(result);
  };

  const viewerContextValue = useMemo(
    () => ({ viewerId: user.id, membersById: new Map((users || []).map((u) => [u.id, u])) }),
    [user.id, users]
  );

  // New work goes into the project on screen if this person plans it,
  // otherwise their first one. The assignee defaults to someone assignable.
  const defaultProjectFor = () => (plannableProjects.some((p) => p.id === projectId) ? projectId : plannableProjects[0]?.id || "");
  const openCreate = (status = "todo") => {
    const draftNew = emptyDraft(status, assignable(users), user.id, defaultProjectFor());
    if (!assignable(users).some((u) => u.id === draftNew.assigneeId)) draftNew.assigneeId = assignable(users)[0]?.id || "";
    setDraft(draftNew); setSaveError("");
  };
  // Assign Task → new-task dialog prefilled with this member as assignee.
  const openCreateFor = (member) => { setDraft({ ...emptyDraft("todo", users, member.id, defaultProjectFor()), assigneeId: member.id }); setSaveError(""); };
  const openEdit = (task) => {
    setDraft({ ...task, originalProjectId: task.projectId, originalDue: task.due, originalStatus: task.status, originalRecurring: Boolean(task.recurrence), reopenReason: "", reminderRows: task.reminderCount ? null : [], originalReminders: [], remindersForSeries: false });
    setSaveError("");
    // Reminders live in their own table and load on open. Only applied if
    // the same task is still open by the time they arrive.
    if (task.reminderCount) {
      api.getTaskReminders(currentId, task.projectId, task.id)
        .then(({ reminders }) => setDraft((prev) => (prev && prev.id === task.id
          ? { ...prev, reminderRows: reminders.map(reminderToRow), originalReminders: reminders.map(({ minutesBefore, method }) => ({ minutesBefore, method })) }
          : prev)))
        .catch(() => setDraft((prev) => (prev && prev.id === task.id ? { ...prev, reminderRows: [], remindersError: true } : prev)));
    }
  };
  const openEditById = (id) => { const t = tasks.find((x) => x.id === id); if (t) openEdit(t); };
  // The socket handler is registered once; the ref always points at the
  // current openEditById so a pop-up click opens the task from today's list.
  const openEditByIdRef = useRef(openEditById);
  openEditByIdRef.current = openEditById;
  const closeDialog = () => { setDraft(null); setSaveError(""); };

  const saveDraft = async () => {
    if (!draft.title.trim()) return;
    if (!draft.projectId) { setSaveError("Choose which project this task belongs to."); return; }
    setSaving(true);
    setSaveError("");
    setUploadPhase(false);
    try {
      let taskProjectId = draft.projectId;
      if (taskProjectId === "__general__") {
        const { projectId: generalId } = await api.ensureGeneralProject(currentId);
        taskProjectId = generalId;
      }
      let savedTask;
      let taskId;

      if (draft.id) {
        const isOwnTask = isAssignedTo(draft, user.id);
        // PM/BA of this project plan everything; an assignee sends status only.
        const manager = canPlanProject(currentUser, projects.find((p) => p.id === draft.originalProjectId));
        const patch = manager
          ? { title: draft.title, description: draft.description, meetingNotes: draft.meetingNotes || "", status: draft.status, priority: draft.priority, assigneeId: draft.assigneeId, assignee2Id: draft.assignee2Id || null, due: draft.due, dueTime: draft.dueTime || null, endTime: draft.endTime || null }
          : { status: draft.status };
        // Only send a status the user changed here: sub-tasks ticked while the
        // dialog was open may have completed this task on the server.
        if (patch.status === draft.originalStatus) delete patch.status;
        if (patch.status && draft.originalStatus === "done") patch.reopenReason = (draft.reopenReason || "").trim();
        if (manager && draft.clearReminderFrom) patch.reminderFrom = null;
        if (manager) {
          if (!draft.recurrenceParentId) patch.recurrence = draft.recurrence || null;
          else if (draft.stopSeries) patch.recurrence = null;
        }
        const routeProjectId = draft.originalProjectId || taskProjectId;
        if (manager && taskProjectId !== draft.originalProjectId) {
          patch.projectId = taskProjectId;
        }
        let { task } = await api.updateTask(currentId, routeProjectId, draft.id, patch);
        // Reminders: only sent when they actually changed (and loaded), and
        // AFTER the task update so they count back from the new date/time.
        if ((manager || isOwnTask) && draft.due && Array.isArray(draft.reminderRows)) {
          const wanted = rowsToReminders(draft.reminderRows);
          if (remindersKey(wanted) !== remindersKey(draft.originalReminders)) {
            try {
              await api.setTaskReminders(currentId, patch.projectId || routeProjectId, draft.id, wanted, draft.remindersForSeries ? "series" : "this");
              task = { ...task, reminderCount: wanted.length };
            } catch (err) {
              setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)));
              setSaveError(`Saved, but the reminders didn't: ${err.message}`);
              return;
            }
          }
        }
        savedTask = task;
        taskId = draft.id;
      } else {
        const { title, description, meetingNotes, status, priority, assigneeId, assignee2Id, due, dueTime, endTime, recurrence } = draft;
        const { task } = await api.createTask(currentId, taskProjectId, {
          title, description, meetingNotes: meetingNotes || "", status, priority, assigneeId, assignee2Id: assignee2Id || null, due, dueTime, endTime: endTime || null,
          recurrence: recurrence || null,
          // Reminders count back from the due date, so none without one.
          reminders: due ? rowsToReminders(draft.reminderRows) : [],
          links: draft.pendingLinks,
        });
        savedTask = task;
        taskId = task.id;
      }

      const uploadJobs = [];
      if (!draft.id) {
        draft.pendingFiles.forEach((f) => uploadJobs.push({ label: `file "${f.name}"`, run: () => api.uploadAttachment(currentId, taskProjectId, taskId, f) }));
      }

      if (uploadJobs.length > 0) {
        setUploadPhase(true);
        const results = await Promise.allSettled(uploadJobs.map((j) => j.run()));
        const failed = results.map((r, i) => (r.status === "rejected" ? uploadJobs[i].label : null)).filter(Boolean);
        await refreshTasks();
        if (failed.length > 0) {
          setSaveError(`Saved, but ${failed.length === 1 ? "this didn't" : "these didn't"} upload: ${failed.join(", ")}. You can try adding ${failed.length === 1 ? "it" : "them"} again below.`);
          return;
        }
      } else if (draft.recurrence || savedTask.recurrence || draft.stopSeries) {
        await refreshTasks();
      } else if (draft.id) {
        setTasks((prev) => prev.map((t) => (t.id === savedTask.id ? savedTask : t)));
      } else {
        setTasks((prev) => [...prev, savedTask]);
      }

      setDraft(null);
      // If this task created the General project on the fly, make sure the
      // projects list reflects it right away (sidebar, Board filter, etc.).
      if (draft.projectId === "__general__") refreshProjects();
    } catch (err) {
      setSaveError(err.message || "Something went wrong saving this task. Please try again.");
    } finally {
      setSaving(false);
      setUploadPhase(false);
    }
  };

  const deleteTask = async (id) => {
    await api.deleteTask(currentId, draft.projectId, id);
    // Its sub-tasks go with it (ON DELETE CASCADE).
    setTasks((prev) => prev.filter((t) => t.id !== id && t.parentId !== id));
    setDraft(null);
  };

  const bulkAddTasks = async ({ tasks, due, priority, projectId: chosenProjectId }) => {
    let targetProject = chosenProjectId;
    if (targetProject === "__general__") {
      const { projectId: generalId } = await api.ensureGeneralProject(currentId);
      targetProject = generalId;
    }
    const { tasks: created } = await api.createTasksBulk(currentId, targetProject, { tasks, due, priority });
    setTasks((prev) => [...prev, ...created]);
    if (chosenProjectId === "__general__") refreshProjects();
  };

  // Board drag and drop: the new status (through the normal status rules)
  // and, for planners, the column's new order. Both show at once.
  // A board drag: the new column and where in it. `order` is the column's
  // full order (PM/BA); `position` places just this card (an assignee moving
  // their own card). Everything shows at once; refetches keep it until saved.
  const moveTask = async (task, status, { order = null, position, reopenReason } = {}) => {
    const placed = new Map(order ? order.map((id, i) => [id, i + 1]) : position !== undefined ? [[task.id, position]] : []);
    const tokens = new Map([...placed].map(([id, pos]) => [id, setPending(pendingPosition, id, pos)]));
    if (placed.size && status === task.status) setTasks((prev) => prev.map(overlayPending));
    const extra = { ...(reopenReason ? { reopenReason } : {}), ...(position !== undefined && !order ? { boardPosition: position } : {}) };
    try {
      await Promise.all([
        status !== task.status ? setTaskStatus(task, status, extra) : null,
        // Column orders are stored one after another too: the last drop wins.
        order ? enqueueSave("board-order", () => api.setBoardOrder(currentId, order)) : null,
      ]);
    } catch (err) {
      window.alert(err.message || "Couldn't move that task.");
    } finally {
      if (placed.size) {
        for (const [id, token] of tokens) clearPending(pendingPosition, id, token);
        refreshTasksRef.current();
      }
    }
  };
  const onBoardDrag = useCallback((active) => {
    boardDragging.current = active;
    if (!active && refetchWaiting.current) { refetchWaiting.current = false; refreshTasksRef.current(); }
  }, []);
  const completeTask = async (id) => {
    const target = tasks.find((t) => t.id === id);
    if (!target || target.status === "done" || pendingStatus.current.get(id)?.value === "done") return;
    try { await setTaskStatus(target, "done"); }
    catch (err) { window.alert(err.message || "Couldn't complete that task."); }
  };

  const setRole = async (userId, role) => {
    const { members } = await api.setMemberRole(currentId, userId, role);
    setUsers(members);
  };

  const setProjectLeadFor = async (pid, leadId) => {
    await api.setProjectLead(currentId, pid, leadId);
    await refreshProjects();
  };

  const setTitle = async (userId, title) => {
    const { members } = await api.setMemberTitle(currentId, userId, title);
    setUsers(members);
  };

  const removeMember = async (userId) => {
    const { members } = await api.removeMember(currentId, userId);
    setUsers(members);
  };

  const invite = async (email) => {
    const result = await api.inviteToWorkspace(currentId, email);
    if (result.members) setUsers(result.members); // existing user added immediately — reflect it now, not after a refresh
    return result;
  };

  const markRead = async (id) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    await api.markNotificationRead(id);
  };
  const markAllRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    await api.markAllRead();
  };

  if (workspaceLoading) {
    return (
      <LogoLoader label="Loading your account…" />
    );
  }

  if (!currentId) {
    return <CreateWorkspaceScreen />;
  }

  if (loadError) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div className="tfh-card" style={{ maxWidth: 420, padding: 28, textAlign: "center" }}>
          <Logo size={40} />
          <div style={{ fontSize: 14, margin: "14px 0 16px", color: "var(--pri-high)" }}>{loadError}</div>
          <button className="tfh-btn tfh-btn-accent" onClick={() => loadAll(currentId)}>Try again</button>
          <button className="tfh-btn tfh-btn-ghost" style={{ marginLeft: 8 }} onClick={logout}><LogOut size={13} /> Sign out</button>
        </div>
      </div>
    );
  }

  if (loading || projectsLoading) {
    return (
      <LogoLoader label={`Loading ${current?.name || "your workspace"}…`} />
    );
  }

  if (!projectId && !canStartProject && !isExec) {
    return <CreateProjectScreen canManage={canStartProject} onCreate={createProject} workspaceName={current?.name} logout={logout} />;
  }

  const visibleNav = navFor(role, user.isPlatformAdmin).filter((n) => projectId || WORKSPACE_VIEWS.includes(n.id));

  return (
    <ViewerContext.Provider value={viewerContextValue}>
    <div style={{ display: "flex", minHeight: "100vh" }}>
      {/* Sidebar */}
      <div
        className={`tfh-sidebar ${mobileNavOpen ? "open" : ""}`}
        style={{ width: sidebarWidth, borderRight: "1px solid var(--line)", padding: "10px 10px 16px", display: "flex", flexDirection: "column", gap: 14, background: "var(--sidebar)", position: "sticky", top: 0, height: "100vh", overflowY: "auto", flexShrink: 0 }}
      >
        <div
          className={`tfh-sidebar-resizer ${resizing ? "active" : ""}`}
          onMouseDown={startResize}
          onDoubleClick={() => setSidebarWidthPersisted(SIDEBAR_DEFAULT_WIDTH)}
          onKeyDown={(e) => {
            // Keyboard-resizable too, since a drag handle is unusable
            // without a pointer.
            if (e.key === "ArrowLeft") { e.preventDefault(); setSidebarWidthPersisted(sidebarWidth - 16); }
            if (e.key === "ArrowRight") { e.preventDefault(); setSidebarWidthPersisted(sidebarWidth + 16); }
          }}
          role="separator" aria-orientation="vertical" tabIndex={0}
          aria-label="Resize the sidebar"
          aria-valuenow={sidebarWidth} aria-valuemin={SIDEBAR_MIN_WIDTH} aria-valuemax={SIDEBAR_MAX_WIDTH}
          title="Drag to resize · double-click to reset"
        />
        <WorkspaceSwitcher />

        {/* Plane-style primary action — for the people who assign work. */}
        {canManage && (
          <button className="pmy-new-item" onClick={() => { openCreate("todo"); setMobileNavOpen(false); }}>
            <SquarePen size={15} /> New task
          </button>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div className="pmy-section-label">Workspace</div>
          {/* Files sits directly under Board (the Chief's layout): it's where
              people go next after the board, not a back-office page. */}
          {visibleNav.filter((n) => TOP_NAV_IDS.includes(n.id)).map((n) => (
            <React.Fragment key={n.id}>
              <button className={`tfh-nav-item ${shownView === n.id ? "active" : ""}`} onClick={() => { setView(n.id); setMobileNavOpen(false); }}>
                <n.icon size={16} /> {n.label}
              </button>

            </React.Fragment>
          ))}
        </div>

        {!isExec && <ProjectsSidebarList
          workspaceId={currentId}
          onProjectsChanged={refreshProjects}
          projects={projects}
          activeFilter={projectFilter}
          canManage={canStartProject}
          viewer={currentUser}
          onCreateProject={createProject}
          onReorder={async (orderedIds) => { await api.reorderProjects(currentId, orderedIds); refreshProjects(); }}
          onSetComplete={async (id, complete) => { await api.setProjectComplete(currentId, id, complete); await refreshProjects(); }}
          onEditProject={(p) => setEditingProject(p)}
          onDeleteProject={async (id) => {
            await api.deleteProject(currentId, id);
            const remaining = await refreshProjects();
            if (id === projectId || id === projectFilter) {
              const next = (remaining || []).find((p) => p.id !== id);
              if (next) switchProject(next.id);
              setProjectFilter("all");
            }
            setTasks((prev) => prev.filter((t) => t.projectId !== id));
          }}
          onSelectProject={(id) => {
            if (id !== "all") switchProject(id);
            setProjectFilter(id);
            setView("board");
            setMobileNavOpen(false);
          }}
        />}

        <nav style={{ display: "flex", flexDirection: "column", gap: 1 }}>
          <div className="pmy-section-label">Views</div>
          {visibleNav.filter((n) => !TOP_NAV_IDS.includes(n.id)).map((n) => (
            <button key={n.id} className={`tfh-nav-item ${shownView === n.id ? "active" : ""}`} onClick={() => { setView(n.id); setMobileNavOpen(false); }}>
              <n.icon size={16} /> {n.label}
            </button>
          ))}
        </nav>

      </div>

      {editingProject && (
        <ProjectDetailsModal
          workspaceId={currentId}
          project={editingProject} users={users}
          onClose={() => setEditingProject(null)}
          onSaved={refreshProjects}
        />
      )}

      {editProfileOpen && (
        <EditProfileModal
          member={currentUser}
          currentUser={user}
          workspaceId={currentId}
          onClose={() => setEditProfileOpen(false)}
          onProfileUpdated={async (updatedUser) => {
            setUser(updatedUser);
            invalidateAvatarCache(updatedUser.id);
            if (currentId) {
              const { members } = await api.getMembers(currentId);
              setUsers(members);
            }
          }}
          onMembersUpdated={setUsers}
        />
      )}

      {/* Main */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <div className="pmy-header">
          <button className="tfh-btn tfh-btn-ghost tfh-show-mobile-only" onClick={() => setMobileNavOpen(true)} aria-label="Open menu"><PanelLeft size={16} /></button>
          {/* Breadcrumb, Plane-style: where you are, not what day it is. */}
          {(() => {
            const nav = NAV.find((n) => n.id === shownView);
            const proj = shownView === "board" && projectFilter !== "all" ? projects.find((p) => p.id === projectFilter) : null;
            const Icon = nav?.icon || LayoutDashboard;
            return (
              <nav className="pmy-crumbs" aria-label="Breadcrumb">
                <span className="pmy-crumb muted tfh-hide-mobile">{current?.name || "Workspace"}</span>
                <ChevronRight size={13} className="pmy-crumb-sep tfh-hide-mobile" />
                {proj && (
                  <>
                    <span className="pmy-crumb"><span className="pmy-project-badge">{proj.identifier || "PRJ"}</span>{proj.name}</span>
                    <ChevronRight size={13} className="pmy-crumb-sep" />
                  </>
                )}
                <span className="pmy-crumb strong"><Icon size={14} /> {nav?.label || "Dashboard"}</span>
              </nav>
            );
          })()}
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", minWidth: 0 }}>
            {/* Search sits with the other top-right actions, left of Quick
                add — it's a tool you reach for, not page furniture. */}
            {!isExec && (
              <GlobalSearch
                workspaceId={currentId} tasks={tasks} users={users} currentUserId={user.id}
                onOpenTask={openEdit}
                onOpenActivityDay={(hit) => setSearchActivity(hit)}
              />
            )}
            {canManage && (
              <button className="tfh-btn tfh-btn-accent pmy-btn-sm" style={{ flexShrink: 0 }} onClick={() => openCreate("todo")}>
                <Plus size={14} /> <span className="tfh-hide-mobile">Add task</span><span className="tfh-show-mobile-only">Add</span>
              </button>
            )}
            <NotificationBell
              notifications={notifications} onOpenTask={openEditById}
              onMarkRead={markRead} onMarkAll={markAllRead}
              permission={permission} onRequestPermission={requestPermission}
            />
            <ThemeMenu />
            <div style={{ width: 1, height: 22, background: "var(--line)", margin: "0 2px", flexShrink: 0 }} />
            <AccountMenu
              member={currentUser}
              authUser={user}
              onEditProfile={() => setEditProfileOpen(true)}
              onSignOut={logout}
            />
          </div>
        </div>

        <div className="pmy-main">
          <Suspense fallback={<ViewLoading />}>
          {shownView === "executive" && isExec && <ExecutiveDashboard workspaceId={currentId} />}
          {shownView === "payments" && (seesFinance(role) || seesPaymentStatus(role)) && (
            <PaymentsView workspaceId={currentId} projects={projects} viewer={currentUser} />
          )}
          {shownView === "mytasks" && (
            <BoardView
              mine tasks={tasks} users={users} projects={projects} onOpen={openEdit} onComplete={completeTask} onMove={moveTask} onDragActive={onBoardDrag} onAdd={openCreate} onBulkAdd={() => {}} onCreateProject={createProject} viewer={currentUser}
              search={search} setSearch={setSearch}
              priorityFilter={priorityFilter} setPriorityFilter={setPriorityFilter}
              assigneeFilter="all" setAssigneeFilter={() => {}}
              statusFilter={statusFilter} setStatusFilter={setStatusFilter}
              projectFilter={myTasksProject} setProjectFilter={setMyTasksProject}
              workspaceId={currentId}
            />
          )}
          {shownView === "dashboard" && (
            <DashboardView
              workspaceId={currentId} tasks={tasks} users={users} currentUser={currentUser} projects={projects}
              onOpen={openEdit} hasProject={!!projectId} onCreateProject={createProject} onAssignTask={openCreateFor}
            />
          )}
          {shownView === "board" && (
            <BoardView
              tasks={tasks} users={users} projects={projects} onOpen={openEdit} onComplete={completeTask} onMove={moveTask} onDragActive={onBoardDrag} onAdd={openCreate} onBulkAdd={() => setBulkAddOpen(true)} onCreateProject={createProject} viewer={currentUser}
              search={search} setSearch={setSearch}
              priorityFilter={priorityFilter} setPriorityFilter={setPriorityFilter}
              assigneeFilter={assigneeFilter} setAssigneeFilter={setAssigneeFilter}
              statusFilter={statusFilter} setStatusFilter={setStatusFilter}
              projectFilter={projectFilter} setProjectFilter={setProjectFilter}
              workspaceId={currentId} onOpenFiles={() => setView("files")}
            />
          )}
          {shownView === "team" && <TeamView tasks={tasks} users={users} currentUser={currentUser} onOpen={openEdit} onSetRole={setRole} onSetTitle={setTitle} onRemoveMember={removeMember} onInvite={invite} canManage={canManage} workspaceId={currentId} projects={projects} onSetProjectLead={setProjectLeadFor} />}
          {shownView === "calendar" && <CalendarView tasks={tasks} users={users} onOpen={openEdit} workspaceId={currentId} canManage={canStartProject} currentUser={currentUser} />}
          {shownView === "activity" && <ActivityLogView workspaceId={currentId} users={users} projects={projects} currentUser={currentUser} isAdmin={role === "admin"} />}
          {shownView === "tenders" && <TendersView workspaceId={currentId} users={users} viewer={currentUser} onOpenProject={(id) => { switchProject(id); setView("board"); }} />}
          {shownView === "lifecycle" && <LifecycleView workspaceId={currentId} users={users} />}
          {shownView === "files" && (
            <DocumentsView
              workspaceId={currentId} projectId={projectId} projects={projects}
              projectName={currentProject?.name} viewer={currentUser}
            />
          )}
          {shownView === "milestones" && (
            <MilestonesView
              workspaceId={currentId} projects={projects}
              currentProjectId={projectFilter !== "all" ? projectFilter : projectId}
              viewer={currentUser}
            />
          )}
          {shownView === "gantt" && (
            <GanttView workspaceId={currentId} tasks={tasks} projects={projects} users={users} onOpen={openEdit} />
          )}
          {shownView === "superadmin" && user.isPlatformAdmin && (
            <SuperAdminView currentUserId={user.id} onOpenWorkspace={(id) => { switchWorkspace(id); setView("dashboard"); }} />
          )}
          {shownView === "admin" && isAdmin && (
            <AdminPanelView
              users={users} currentUser={currentUser}
              tasks={tasks} projects={projects} onOpen={openEdit}
              onSetRole={setRole} onSetTitle={setTitle} onRemoveMember={removeMember} onInvite={invite}
              canManage={canManage} workspaceId={currentId} onSetProjectLead={setProjectLeadFor}
              workspaceName={current?.name} onWorkspaceRenamed={refreshWorkspaces}
            />
          )}
          </Suspense>
        </div>
      </div>

      {searchActivity && (
        <ActivityDetailModal
          item={searchActivity}
          projects={projects}
          currentUserId={user.id}
          onClose={() => setSearchActivity(null)}
          onSetStatus={async (hit, next) => {
            await api.setActivityBlockStatus(currentId, hit.entryDate, hit.blockIndex, next);
          }}
        />
      )}

      {draft && <TaskDialog key={draft.id || "new"} draft={draft} setDraft={setDraft} users={users} projects={projects} onClose={closeDialog} onSave={saveDraft} onDelete={deleteTask} saving={saving} saveError={saveError} uploadPhase={uploadPhase} viewer={currentUser} workspaceId={currentId} currentUserId={user.id} tasks={tasks} onOpenTask={openEdit} onSetStatus={setTaskStatus} onTaskCreated={refreshTasks} />}
      {bulkAddOpen && <BulkAddModal users={assignable(users)} projects={plannableProjects} currentProjectId={defaultProjectFor()} currentUserId={user.id} onClose={() => setBulkAddOpen(false)} onSubmit={bulkAddTasks} />}
    </div>
    </ViewerContext.Provider>
  );
}
