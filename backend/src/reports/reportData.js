const { pool } = require("../pool");

async function gatherReportData({ workspaceId, userId = null, projectId = null, from = null, to = null }) {
  const { rows: wsRows } = await pool.query(
    "SELECT id, name FROM workspaces WHERE id = $1",
    [workspaceId]
  );
  const workspace = wsRows[0];
  if (!workspace) return null;

  const { rows: members } = await pool.query(
    `SELECT u.id, u.name, u.email, m.title, m.role
     FROM workspace_members m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = $1 ${userId ? "AND u.id = $2" : ""}
     ORDER BY u.name ASC`,
    userId ? [workspaceId, userId] : [workspaceId]
  );

  const { rows: projects } = await pool.query(
    `SELECT p.id, p.name, p.description, to_char(p.deadline, 'YYYY-MM-DD') AS deadline,
            to_char(p.start_date, 'YYYY-MM-DD') AS "startDate", p.completed_at AS "completedAt",
            l.name AS "leadName"
     FROM projects p LEFT JOIN users l ON l.id = p.lead_id
     WHERE p.workspace_id = $1 ${projectId ? "AND p.id = $2" : ""}
     ORDER BY p.position ASC NULLS LAST, p.created_at ASC`,
    projectId ? [workspaceId, projectId] : [workspaceId]
  );

  // ---- tasks ----
  const taskParams = [workspaceId];
  let taskWhere = "t.workspace_id = $1";
  if (userId) { taskParams.push(userId); taskWhere += ` AND (t.assignee_id = $${taskParams.length} OR t.assignee_2_id = $${taskParams.length})`; }
  if (projectId) { taskParams.push(projectId); taskWhere += ` AND t.project_id = $${taskParams.length}`; }
  if (from) { taskParams.push(from); taskWhere += ` AND (t.due IS NULL OR t.due >= $${taskParams.length})`; }
  if (to) { taskParams.push(to); taskWhere += ` AND (t.due IS NULL OR t.due <= $${taskParams.length})`; }

  const { rows: tasks } = await pool.query(
    `SELECT t.id, t.title, t.description, t.meeting_notes AS "meetingNotes", t.status, t.priority,
            t.project_id AS "projectId", t.assignee_id AS "assigneeId",
            a.name AS "assigneeName", t.assignee_2_id AS "assignee2Id", a2.name AS "assignee2Name",
            c.name AS "createdByName",
            to_char(t.due, 'YYYY-MM-DD') AS due,
            to_char(t.due_time, 'HH24:MI') AS "dueTime",
            to_char(t.end_time, 'HH24:MI') AS "endTime",
            to_char(t.reminder_from, 'YYYY-MM-DD') AS "reminderFrom",
            t.parent_id AS "parentId",
            (SELECT p.identifier FROM projects p WHERE p.id = t.project_id) || '-' || t.sequence_id AS key,
            t.created_at AS "createdAt", t.completed_at AS "completedAt",
            (t.recurrence IS NOT NULL OR t.recurrence_parent_id IS NOT NULL) AS recurring
     FROM tasks t
     LEFT JOIN users a ON a.id = t.assignee_id
     LEFT JOIN users a2 ON a2.id = t.assignee_2_id
     LEFT JOIN users c ON c.id = t.created_by
     WHERE ${taskWhere}
     ORDER BY t.due ASC NULLS LAST, t.created_at ASC`,
    taskParams
  );

  for (const t of tasks) {
    if (t.reminderFrom) t.title = `${t.title} (Reminder from ${t.reminderFrom.split("-").reverse().join("/")})`;
  }

  // ---- logged activities (the day-book entries, separate from tasks) ----
  const logParams = [workspaceId];
  let logWhere = "al.workspace_id = $1";
  if (userId) { logParams.push(userId); logWhere += ` AND al.user_id = $${logParams.length}`; }
  if (from) { logParams.push(from); logWhere += ` AND al.entry_date >= $${logParams.length}`; }
  if (to) { logParams.push(to); logWhere += ` AND al.entry_date <= $${logParams.length}`; }

  const { rows: activityLogs } = await pool.query(
    `SELECT al.id, al.user_id AS "userId", u.name AS "userName",
            to_char(al.entry_date, 'YYYY-MM-DD') AS "entryDate", al.content
     FROM activity_logs al JOIN users u ON u.id = al.user_id
     WHERE ${logWhere}
     ORDER BY al.entry_date ASC, u.name ASC`,
    logParams
  );

  const projectIds = projects.map((p) => p.id);
  // Milestones: the project's own key dates. The project report prints them;
  // the team report ignores them.
  const { rows: milestones } = projectIds.length
    ? await pool.query(
        `SELECT m.id, m.project_id AS "projectId", m.title, m.description,
                to_char(m.target_date, 'YYYY-MM-DD') AS "targetDate"
         FROM project_milestones m WHERE m.project_id = ANY($1)
         ORDER BY m.target_date ASC NULLS LAST, m.position ASC`,
        [projectIds]
      )
    : { rows: [] };
  const milestoneIds = milestones.map((m) => m.id);
  const { rows: milestoneLinks } = milestoneIds.length
    ? await pool.query(
        `SELECT milestone_id AS "milestoneId", label, url FROM milestone_links
         WHERE milestone_id = ANY($1) ORDER BY position ASC, created_at ASC`,
        [milestoneIds]
      )
    : { rows: [] };

  return {
    workspace,
    members,
    projects,
    tasks,
    activityLogs,
    milestones: milestones.map((m) => ({ ...m, links: milestoneLinks.filter((l) => l.milestoneId === m.id) })),
    scope: { userId, projectId, from, to },
  };
}

module.exports = { gatherReportData };
