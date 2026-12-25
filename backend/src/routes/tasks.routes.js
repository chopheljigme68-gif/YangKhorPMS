const express = require("express");
const fs = require("fs");
const {
  getTasks, getTaskById, createTask, updateTask, deleteTask, moveChildrenToProject, getProjectById, getMembership, addProjectMember,
  rollUpParent, countOpenChildren, addStatusHistory, getStatusHistory, getProjectPlannerIds,
  deleteUntouchedFutureOccurrences, promoteNextSeriesHead, addRecurrenceException, stopSeries,
  getAttachmentsForTask, getAttachmentById, addAttachment, deleteAttachment,
  getCommentsForTask, addComment,
  getLinksForTask, addLink, getLinkById, deleteLink,
} = require("../db");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, requireProjectInWorkspace, denyRole } = require("../middleware/workspace");
const { notify, broadcastTaskChange } = require("../utils/notify");
const { canPlanProject } = require("../utils/roles");
const { taskUpload } = require("../utils/upload");
const { normalizeRecurrence, localDateStr } = require("../utils/recurrence");
const { generateForTask } = require("../utils/recurrenceRunner");

// 'YYYY-MM-DD' -> 'dd/mm/yyyy' (this office reads day-first).
const ddmmyyyy = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
const {
  normalizeReminders, getTaskReminders, setTaskReminders, rearmReminders, upcomingSeriesTaskIds,
} = require("../utils/taskReminders");

const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember, denyRole("executive"), requireProjectInWorkspace);

const STAGE_LABEL = { todo: "To Do", in_progress: "In Progress", blocked: "Blocked", on_hold: "On Hold", done: "Completed" };
// PM/BA of this project, or an admin (BRD section 3: PM and BA assign work).
const isManager = (req) => canPlanProject(req.membership, req.project, req.user.id);

const TIME_RE = /^\d{2}:\d{2}$/;
function validateTimeRange(startTime, endTime) {
  if (endTime === undefined || endTime === null || endTime === "") return null;
  if (!TIME_RE.test(endTime)) return "End time must be in HH:MM format";
  if (!startTime) return "Add a start time before setting an end time";
  if (!TIME_RE.test(startTime)) return "Start time must be in HH:MM format";
  if (endTime <= startTime) return "The end time has to be after the start time";
  return null;
}

function parseClockTime(raw) {
  const m = raw.trim().match(/^(\d{1,2})[:.](\d{2})\s*(AM|PM|am|pm)?$/);
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const minutes = parseInt(m[2], 10);
  const meridiem = m[3]?.toUpperCase();
  if (hours > 23 || minutes > 59) return null;
  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}
// The accountable assignee or the collaborator.
const isOwnerOf = (userId, task) => Boolean(task) && (task.assigneeId === userId || task.assignee2Id === userId);

const canTouchTask = (req, task) => isManager(req) || isOwnerOf(req.user.id, task);

const TASK_STATUSES = ["todo", "in_progress", "blocked", "on_hold", "done"];
// Fields an assignee may NOT change; they update status only (Appendix A).
const PLANNER_FIELDS = ["title", "description", "meetingNotes", "priority", "assigneeId", "assignee2Id", "due", "dueTime", "endTime"];
const sameValue = (a, b) => (a ?? "") === (b ?? "");

async function assertBelongsToProject(taskId, projectId) {
  const task = await getTaskById(taskId);
  if (!task || task.projectId !== projectId) return null;
  return task;
}

// Executives are never operational assignees (BRD section 3).
async function assignableError(workspaceId, userId, label = "The assignee") {
  const membership = await getMembership(workspaceId, userId);
  if (!membership) return `${label} is not a member of this workspace`;
  if (membership.role === "executive") return `${label} has an executive account and can't be given work`;
  return null;
}

// Assigning someone puts them on the project's team, so "eligible project
// members" (Appendix A, step 2) and the people actually doing the work match.
async function addToTeam(projectId, ...userIds) {
  for (const id of userIds) if (id) await addProjectMember(projectId, id);
}

async function notifyPlanners(req, task, message, type) {
  for (const userId of await getProjectPlannerIds(task.projectId)) {
    if (userId === req.user.id) continue;
    await notify({ userId, type, taskId: task.id, taskTitle: task.title, workspaceId: req.params.workspaceId, message });
  }
}

router.get("/", async (req, res, next) => {
  try {
    res.json({ tasks: await getTasks(req.params.projectId) });
  } catch (err) { next(err); }
});

router.post("/", async (req, res, next) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: "Only an admin, or this project's PM or BA, can create tasks" });
    const { title, description, meetingNotes, status, priority, assigneeId, assignee2Id, due, dueTime, endTime, links, recurrence, reminders: rawReminders, parentId } = req.body || {};
    if (!title || !title.trim()) return res.status(400).json({ error: "Title is required" });
    if (parentId) {
      const parent = await getTaskById(parentId);
      if (!parent || parent.projectId !== req.params.projectId) return res.status(400).json({ error: "The parent task isn't in this project" });
      if (parent.parentId) return res.status(400).json({ error: "A sub-task can't have its own sub-tasks" });
      if (recurrence) return res.status(400).json({ error: "A sub-task can't repeat — set the schedule on its parent instead" });
    }
    if (!assigneeId) return res.status(400).json({ error: "Assignee is required" });
    if (status !== undefined && status !== null && !TASK_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${TASK_STATUSES.join(", ")}` });
    }
    if (assignee2Id) {
      if (assignee2Id === assigneeId) return res.status(400).json({ error: "The collaborator must be a different person" });
      const err2 = await assignableError(req.params.workspaceId, assignee2Id, "The collaborator");
      if (err2) return res.status(400).json({ error: err2 });
    }
    const assigneeErr = await assignableError(req.params.workspaceId, assigneeId);
    if (assigneeErr) return res.status(400).json({ error: assigneeErr });
    const timeError = validateTimeRange(dueTime, endTime);
    if (timeError) return res.status(400).json({ error: timeError });
    const { recurrence: rule, error: ruleError } = normalizeRecurrence(recurrence);
    if (ruleError) return res.status(400).json({ error: ruleError });
    if (rule && !due) return res.status(400).json({ error: "Pick a due date — a repeating activity repeats from its first date" });
    const { reminders, error: reminderError } = normalizeReminders(rawReminders);
    if (reminderError) return res.status(400).json({ error: reminderError });
    if (reminders.length && !due) return res.status(400).json({ error: "Pick a due date — a reminder counts back from it" });

    const task = await createTask({
      title: title.trim(), description, meetingNotes, status, priority, assigneeId, assignee2Id: assignee2Id || null, due, dueTime, endTime, links,
      recurrence: rule, parentId: parentId || null,
      createdBy: req.user.id, workspaceId: req.params.workspaceId, projectId: req.params.projectId,
    });

    await addToTeam(task.projectId, assigneeId, assignee2Id);
    await addStatusHistory({ taskId: task.id, to: task.status, changedBy: req.user.id, reason: "Created" });

    // Reminders BEFORE the occurrences are generated: each new occurrence
    // copies the head's reminders as it is created.
    if (reminders.length) {
      await setTaskReminders([task.id], reminders, req.user.id);
      task.reminderCount = reminders.length;
    }

    // Materialise the upcoming occurrences now, so they're on the board the
    // moment the dialog closes instead of on the next hourly sweep.
    if (rule) await generateForTask(task.id);

    if (assignee2Id && assignee2Id !== req.user.id) {
      await notify({
        userId: assignee2Id, type: "assigned", taskId: task.id, taskTitle: task.title,
        workspaceId: req.params.workspaceId,
        message: `${req.user.name} added you as a collaborator on "${task.title}"`,
      });
    }
    if (assigneeId !== req.user.id) {
      await notify({
        userId: assigneeId, type: "assigned", taskId: task.id, taskTitle: task.title,
        workspaceId: req.params.workspaceId, message: `${req.user.name} assigned you "${task.title}" in ${req.project.name}`,
      });
    }

    await rollUpParent(task.parentId, task.status !== "done", req.user.id);
    broadcastTaskChange(req.params.workspaceId, { reason: "created", taskId: task.id, projectId: req.params.projectId });
    res.status(201).json({ task });
  } catch (err) { next(err); }
});

router.post("/bulk", async (req, res, next) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: "Only an admin, or this project's PM or BA, can create tasks" });
    const { tasks, due, priority } = req.body || {};
    if (!Array.isArray(tasks) || tasks.length === 0) return res.status(400).json({ error: "Paste at least one line" });

    const items = tasks.slice(0, 100);
    for (const t of items) {
      if (!t.title || !t.title.trim()) return res.status(400).json({ error: "Every task needs a title" });
      if (!t.assigneeId) return res.status(400).json({ error: `Missing assignee for "${t.title}"` });
      const err = await assignableError(req.params.workspaceId, t.assigneeId, `The assignee for "${t.title}"`);
      if (err) return res.status(400).json({ error: err });
    }

    const created = [];
    const notifyTargets = new Map(); // assigneeId -> count, so each person gets one summary notification

    for (const t of items) {
      const title = t.title.trim();
      const timeMatch = title.match(/^(\d{1,2}[:.]\d{2}\s*(?:AM|PM|am|pm)?)\s*[-–—]?\s*(.*)$/);
      let taskTitle = title;
      let taskTime = t.dueTime || null;
      if (timeMatch && timeMatch[2].trim()) {
        const parsed = parseClockTime(timeMatch[1]);
        if (parsed) { taskTime = parsed; taskTitle = timeMatch[2].trim(); }
      }

      const task = await createTask({
        title: taskTitle, description: typeof t.description === "string" ? t.description.slice(0, 5000) : "", status: "todo", priority: t.priority || priority || "medium",
        assigneeId: t.assigneeId, due: t.due || due, dueTime: taskTime,
        createdBy: req.user.id, workspaceId: req.params.workspaceId, projectId: req.params.projectId,
      });
      created.push(task);
      await addToTeam(task.projectId, t.assigneeId);
      if (t.assigneeId !== req.user.id) notifyTargets.set(t.assigneeId, (notifyTargets.get(t.assigneeId) || 0) + 1);
    }

    for (const [userId, count] of notifyTargets) {
      await notify({
        userId, type: "assigned", taskId: created[0].id, taskTitle: created[0].title,
        workspaceId: req.params.workspaceId,
        message: `${req.user.name} assigned you ${count} task${count > 1 ? "s" : ""} in ${req.project.name}`,
      });
    }

    broadcastTaskChange(req.params.workspaceId, { reason: "created", projectId: req.params.projectId });
    res.status(201).json({ tasks: created });
  } catch (err) { next(err); }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const existing = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Task not found" });

    const manager = isManager(req);
    if (!manager && !isOwnerOf(req.user.id, existing)) {
      return res.status(403).json({ error: "Only the assignee, or this project's PM or BA, can update this task" });
    }
    if (!manager) {
      const touched = PLANNER_FIELDS.some((k) => req.body[k] !== undefined && !sameValue(req.body[k], existing[k]))
        || (req.body.projectId !== undefined && req.body.projectId !== existing.projectId)
        || (req.body.recurrence !== undefined && JSON.stringify(req.body.recurrence || null) !== JSON.stringify(existing.recurrence || null))
        || (req.body.reminderFrom === null && existing.reminderFrom);
      if (touched) return res.status(403).json({ error: "You can update the status of your task. Only its PM or BA can change the rest." });
    }

    const patch = {};
    ["title", "description", "meetingNotes", "status", "priority", "assigneeId", "assignee2Id", "due", "dueTime", "endTime"].forEach((k) => {
      if (req.body[k] !== undefined) patch[k] = req.body[k];
    });
    if (patch.status !== undefined && !TASK_STATUSES.includes(patch.status)) {
      return res.status(400).json({ error: `Status must be one of: ${TASK_STATUSES.join(", ")}` });
    }
    // Where the card sits in its board column. An assignee may place their own
    // card only as part of moving it to another column; ordering the rest of
    // the board is PM/BA work (PUT /workspaces/:id/tasks/order).
    if (req.body.boardPosition !== undefined) {
      const pos = req.body.boardPosition;
      if (pos !== null && !Number.isFinite(pos)) return res.status(400).json({ error: "boardPosition must be a number" });
      if (manager || (patch.status !== undefined && patch.status !== existing.status)) patch.boardPosition = pos;
    }
    const reopening = existing.status === "done" && patch.status !== undefined && patch.status !== "done";
    const reopenReason = String(req.body.reopenReason || "").trim();
    if (reopening) {
      if (!manager) return res.status(403).json({ error: "Only this project's PM or BA can reopen completed work" });
      if (!reopenReason) return res.status(400).json({ error: "Give a reason for reopening it" });
      if (reopenReason.length > 500) return res.status(400).json({ error: "Keep the reason under 500 characters" });
    }
    if (patch.status === "done" && existing.status !== "done") {
      const open = await countOpenChildren(existing.id);
      if (open) return res.status(400).json({ error: `Complete its ${open} open sub-task${open === 1 ? "" : "s"} first` });
    }
    {
      const nextStart = patch.dueTime !== undefined ? patch.dueTime : existing.dueTime;
      const nextEnd = patch.endTime !== undefined ? patch.endTime : existing.endTime;
      const timeError = validateTimeRange(nextStart, nextEnd);
      if (timeError) return res.status(400).json({ error: timeError });
    }
    if (patch.assignee2Id !== undefined && patch.assignee2Id !== null && patch.assignee2Id !== existing.assignee2Id) {
      const nextFirst = patch.assigneeId !== undefined ? patch.assigneeId : existing.assigneeId;
      if (patch.assignee2Id === nextFirst) return res.status(400).json({ error: "The collaborator must be a different person" });
      const err2 = await assignableError(req.params.workspaceId, patch.assignee2Id, "The collaborator");
      if (err2) return res.status(400).json({ error: err2 });
    }
    if (patch.assigneeId && patch.assigneeId !== existing.assigneeId) {
      const err = await assignableError(req.params.workspaceId, patch.assigneeId);
      if (err) return res.status(400).json({ error: err });
    }
    let becameReminder = false;
    {
      const today = localDateStr();
      const nextStatus = patch.status !== undefined ? patch.status : existing.status;
      if (req.body.reminderFrom === null) {
        // Asked for explicitly in the same save — that wins over the rule.
        if (existing.reminderFrom) patch.reminderFrom = null;
      } else if (
        patch.due && existing.due && patch.due > existing.due && existing.due < today &&
        existing.status !== "done" && nextStatus !== "done" && !existing.recurrence
      ) {
        if (!existing.reminderFrom) becameReminder = true;
        patch.reminderFrom = existing.reminderFrom || existing.due;
      }
    }

    if (req.body.projectId !== undefined && req.body.projectId !== existing.projectId) {
      // A sub-task lives where its parent lives; move the parent instead
      // (its sub-tasks follow it, below).
      if (existing.parentId) return res.status(400).json({ error: "A sub-task moves with its parent — move the parent task instead" });
      const target = await getProjectById(req.body.projectId);
      if (!target || target.workspaceId !== req.params.workspaceId) {
        return res.status(400).json({ error: "That project isn't in this workspace" });
      }
      patch.projectId = req.body.projectId;
    }

    let ruleChanged = false;
    let seriesHeadId = null;
    if (req.body.recurrence !== undefined) {
      const { recurrence: rule, error: ruleError } = normalizeRecurrence(req.body.recurrence);
      if (ruleError) return res.status(400).json({ error: ruleError });
      if (rule && existing.parentId) return res.status(400).json({ error: "A sub-task can't repeat — set the schedule on its parent instead" });

      if (existing.recurrenceParentId) {
        if (rule) {
          return res.status(400).json({ error: "Open the first activity in this series to change its schedule. From here you can only stop it repeating." });
        }
        seriesHeadId = existing.recurrenceParentId;
        await stopSeries(seriesHeadId);
        ruleChanged = true;
      } else {
        const nextDue = patch.due !== undefined ? patch.due : existing.due;
        if (rule && !nextDue) return res.status(400).json({ error: "Pick a due date — a repeating activity repeats from its first date" });
        ruleChanged = JSON.stringify(rule) !== JSON.stringify(existing.recurrence || null);
        patch.recurrence = rule;
      }
    }

    const { task, prevStatus, prevAssignee } = await updateTask(req.params.id, patch);
    // Sub-tasks follow their parent to its new project (and take new IDs
    // there, via the sequence trigger).
    if (patch.projectId) await moveChildrenToProject(task.id, patch.projectId);
    await addToTeam(task.projectId, patch.assigneeId, patch.assignee2Id);
    if (task.status !== prevStatus) {
      await addStatusHistory({ taskId: task.id, from: prevStatus, to: task.status, reason: reopening ? reopenReason : "", changedBy: req.user.id });
      if ((task.status === "done") !== (prevStatus === "done")) await rollUpParent(task.parentId, task.status !== "done", req.user.id);
    }

    if (seriesHeadId) {
      // Stopped from an occurrence: clear the series' untouched future
      // occurrences, this task included if it's still ahead of today.
      await deleteUntouchedFutureOccurrences(seriesHeadId, localDateStr());
    } else if (ruleChanged || (patch.due !== undefined && task.recurrence)) {
      await deleteUntouchedFutureOccurrences(task.id, localDateStr());
      if (task.recurrence) await generateForTask(task.id);
    }
    if (patch.due !== undefined || patch.dueTime !== undefined) await rearmReminders([task.id]);

    const reassignedTo = patch.assigneeId && patch.assigneeId !== prevAssignee && patch.assigneeId !== req.user.id ? patch.assigneeId : null;
    if (becameReminder) {
      // One notice per person, worded as a reminder — not a "reassigned"
      // notice as well as a reminder for the same save.
      const from = ddmmyyyy(task.reminderFrom);
      for (const userId of new Set([task.assigneeId, task.assignee2Id].filter((u) => u && u !== req.user.id))) {
        await notify({
          userId, type: "reassigned", taskId: task.id, taskTitle: task.title,
          workspaceId: req.params.workspaceId,
          message: `${req.user.name} sent you a reminder: "${task.title}" (Reminder from ${from}), now due ${ddmmyyyy(task.due)}`,
        });
      }
    } else if (reassignedTo) {
      await notify({
        userId: reassignedTo, type: "reassigned", taskId: task.id, taskTitle: task.title,
        workspaceId: req.params.workspaceId, message: `${req.user.name} reassigned "${task.title}" to you`,
      });
    }
    if (reopening) {
      // Reason on the task's own thread too, where the assignee will look.
      await addComment({ taskId: task.id, userId: req.user.id, body: `Reopened: ${reopenReason}` });
      for (const userId of new Set([task.assigneeId, task.assignee2Id].filter((u) => u && u !== req.user.id))) {
        await notify({
          userId, type: "reopened", taskId: task.id, taskTitle: task.title, workspaceId: req.params.workspaceId,
          message: `${req.user.name} reopened "${task.title}": ${reopenReason}`,
        });
      }
    } else if (patch.status && patch.status !== prevStatus && task.assigneeId !== req.user.id) {
      await notify({
        userId: task.assigneeId, type: "moved", taskId: task.id, taskTitle: task.title,
        workspaceId: req.params.workspaceId, message: `"${task.title}" moved to ${STAGE_LABEL[patch.status] || patch.status}`,
      });
    }
    // Completion and blockers go to the project's PM and BA (Appendix A, step 6).
    if (patch.status && patch.status !== prevStatus && ["done", "blocked"].includes(patch.status)) {
      const verb = patch.status === "done" ? "completed" : "marked as blocked";
      await notifyPlanners(req, task, `${req.user.name} ${verb} "${task.title}" in ${req.project.name}`, patch.status === "done" ? "shipped" : "blocked");
    }

    broadcastTaskChange(req.params.workspaceId, { reason: "updated", taskId: task.id, projectId: req.params.projectId });
    res.json({ task });
  } catch (err) { next(err); }
});

router.get("/:id/history", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    res.json({ history: await getStatusHistory(task.id) });
  } catch (err) { next(err); }
});

router.get("/:id/reminders", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    res.json({ reminders: await getTaskReminders(task.id) });
  } catch (err) { next(err); }
});

router.put("/:id/reminders", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    if (!canTouchTask(req, task)) {
      return res.status(403).json({ error: "Only the task's assignees, or its PM or BA, can set its reminders" });
    }
    const { reminders, error } = normalizeReminders(req.body?.reminders);
    if (error) return res.status(400).json({ error });
    if (reminders.length && !task.due) return res.status(400).json({ error: "Pick a due date — a reminder counts back from it" });

    const inSeries = Boolean(task.recurrence || task.recurrenceParentId);
    const ids = req.body?.scope === "series" && inSeries ? await upcomingSeriesTaskIds(task) : [task.id];
    await setTaskReminders(ids, reminders, req.user.id);
    broadcastTaskChange(req.params.workspaceId, { reason: "reminders", taskId: task.id, projectId: req.params.projectId });
    res.json({ reminders: await getTaskReminders(task.id), updatedTasks: ids.length });
  } catch (err) { next(err); }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const existing = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Task not found" });
    if (!isManager(req)) return res.status(403).json({ error: "Only an admin, or this project's PM or BA, can delete tasks" });
    if (existing.recurrenceParentId && existing.due) {
      await addRecurrenceException(existing.recurrenceParentId, existing.due);
    }
    if (existing.recurrence && !existing.recurrenceParentId) {
      const newHeadId = await promoteNextSeriesHead(req.params.id);
      if (newHeadId && existing.due) await addRecurrenceException(newHeadId, existing.due);
    }
    await deleteTask(req.params.id);
    await rollUpParent(existing.parentId, false, req.user.id);
    broadcastTaskChange(req.params.workspaceId, { reason: "deleted", taskId: req.params.id, projectId: req.params.projectId });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ---------------- attachments ----------------

router.get("/:id/attachments", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    // Any workspace member can view a task's attachments — only adding/removing is restricted.
    res.json({ attachments: await getAttachmentsForTask(req.params.id) });
  } catch (err) { next(err); }
});

router.post("/:id/attachments", (req, res, next) => {
  taskUpload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(404).json({ error: "Task not found" });
    }
    if (!canTouchTask(req, task)) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: "Only the assignee, or this project's PM or BA, can add files" });
    }
    if (!req.file) return res.status(400).json({ error: "No file was uploaded" });

    const attachment = await addAttachment({
      taskId: req.params.id,
      uploadedBy: req.user.id,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      storagePath: req.file.path,
    });

    if (task.assigneeId !== req.user.id) {
      await notify({
        userId: task.assigneeId, type: "attachment", taskId: task.id, taskTitle: task.title,
        workspaceId: req.params.workspaceId, message: `${req.user.name} added a file to "${task.title}"`,
      });
    }

    broadcastTaskChange(req.params.workspaceId, { reason: "attachment", taskId: task.id, projectId: req.params.projectId });
    res.status(201).json({ attachment });
  } catch (err) { next(err); }
});

router.get("/:id/attachments/:attachmentId/file", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    // Any workspace member can view a task's attachments — only adding/removing is restricted.

    const attachment = await getAttachmentById(req.params.attachmentId);
    if (!attachment || attachment.taskId !== req.params.id) return res.status(404).json({ error: "Attachment not found" });
    if (!fs.existsSync(attachment.storagePath)) return res.status(404).json({ error: "File is missing from storage" });

    res.setHeader("Content-Type", attachment.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(attachment.fileName)}"`);
    fs.createReadStream(attachment.storagePath).pipe(res);
  } catch (err) { next(err); }
});

router.delete("/:id/attachments/:attachmentId", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    if (!canTouchTask(req, task)) return res.status(403).json({ error: "Only the assignee, or this project's PM or BA, can remove files" });

    const attachment = await deleteAttachment(req.params.attachmentId);
    if (attachment && attachment.taskId === req.params.id && fs.existsSync(attachment.storagePath)) {
      fs.unlink(attachment.storagePath, () => {});
    }
    broadcastTaskChange(req.params.workspaceId, { reason: "attachment", taskId: req.params.id, projectId: req.params.projectId });
    res.status(204).end();
  } catch (err) { next(err); }
});

// ---------------- comments (flat, chronological — open to every workspace member, not gated by role or assignment) ----------------

router.get("/:id/comments", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    res.json({ comments: await getCommentsForTask(req.params.id) });
  } catch (err) { next(err); }
});

router.post("/:id/comments", async (req, res, next) => {
  try {
    const { body } = req.body || {};
    if (!body || !body.trim()) return res.status(400).json({ error: "Comment can't be empty" });
    if (body.length > 4000) return res.status(400).json({ error: "Keep comments under 4000 characters" });

    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });

    const comment = await addComment({ taskId: req.params.id, userId: req.user.id, body: body.trim() });

    const targets = new Set([task.assigneeId, task.assignee2Id, ...(await getProjectPlannerIds(task.projectId))]);
    targets.delete(req.user.id);
    targets.delete(null);

    for (const userId of targets) {
      await notify({
        userId, type: "comment", taskId: task.id, taskTitle: task.title,
        workspaceId: req.params.workspaceId, message: `${req.user.name} commented on "${task.title}"`,
      });
    }

    broadcastTaskChange(req.params.workspaceId, { reason: "comment", taskId: task.id, projectId: req.params.projectId });
    res.status(201).json({ comment });
  } catch (err) { next(err); }
});

// ---------------- links (external URLs, alongside file attachments) ----------------

router.get("/:id/links", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    // Any workspace member can view a task's links — only adding/removing is restricted.
    res.json({ links: await getLinksForTask(req.params.id) });
  } catch (err) { next(err); }
});

router.post("/:id/links", async (req, res, next) => {
  try {
    const { label, url } = req.body || {};
    if (!url || !url.trim()) return res.status(400).json({ error: "URL is required" });
    let parsed;
    try { parsed = new URL(url.trim()); } catch { return res.status(400).json({ error: "That doesn't look like a valid URL (include https://)" }); }
    if (!["http:", "https:"].includes(parsed.protocol)) return res.status(400).json({ error: "Only http:// or https:// links are allowed" });

    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    if (!canTouchTask(req, task)) return res.status(403).json({ error: "Only the assignee, or this project's PM or BA, can add links" });

    const link = await addLink({
      taskId: req.params.id, addedBy: req.user.id,
      label: (label || "").trim() || parsed.hostname, url: parsed.toString(),
    });

    if (task.assigneeId !== req.user.id) {
      await notify({
        userId: task.assigneeId, type: "link", taskId: task.id, taskTitle: task.title,
        workspaceId: req.params.workspaceId, message: `${req.user.name} added a link to "${task.title}"`,
      });
    }

    broadcastTaskChange(req.params.workspaceId, { reason: "link", taskId: task.id, projectId: req.params.projectId });
    res.status(201).json({ link });
  } catch (err) { next(err); }
});

router.delete("/:id/links/:linkId", async (req, res, next) => {
  try {
    const task = await assertBelongsToProject(req.params.id, req.params.projectId);
    if (!task) return res.status(404).json({ error: "Task not found" });
    if (!canTouchTask(req, task)) return res.status(403).json({ error: "Only the assignee, or this project's PM or BA, can remove links" });

    const link = await getLinkById(req.params.linkId);
    if (!link || link.taskId !== req.params.id) return res.status(404).json({ error: "Link not found" });
    await deleteLink(req.params.linkId);
    broadcastTaskChange(req.params.workspaceId, { reason: "link", taskId: req.params.id, projectId: req.params.projectId });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;