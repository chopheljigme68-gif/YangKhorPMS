const { pool } = require("./pool");

const many = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await pool.query(sql, params)).rows[0] || null;

/* ==================== users ==================== */

const USER_COLUMNS = `id, name, email, password_hash AS "passwordHash", color, initials,
  is_platform_admin AS "isPlatformAdmin", avatar_path AS "avatarPath", avatar_mime AS "avatarMime",
  (avatar_data IS NOT NULL OR avatar_path IS NOT NULL) AS "hasAvatar",
  theme_preference AS "themePreference", accent_color AS "accentColor", accent_tint AS "accentTint",
  default_title AS "defaultTitle", created_at AS "createdAt", password_changed_at AS "passwordChangedAt"`;

async function getUserById(id) {
  return one(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
}

async function getUserByEmail(email) {
  return one(`SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1)`, [email]);
}

const PALETTE = ["#E8A33D", "#6E9BFF", "#4FD1C5", "#E8615B", "#B48CFF", "#8FD16B", "#F0A6CA", "#7FD0E8"];
const initials = (name) => name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();

async function createUser({ name, email, passwordHash, defaultTitle }) {
  const { rows: countRows } = await pool.query("SELECT count(*)::int AS n FROM users");
  const color = PALETTE[countRows[0].n % PALETTE.length];
  const { rows } = await pool.query(
    `INSERT INTO users (name, email, password_hash, color, initials, default_title)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${USER_COLUMNS}`,
    [name, email, passwordHash, color, initials(name), defaultTitle || null]
  );
  return rows[0];
}

// Stamps password_changed_at too: every session token issued before this
// moment is refused from now on (see auth.js).
async function updateUserPassword(userId, passwordHash) {
  await pool.query("UPDATE users SET password_hash = $1, password_changed_at = now() WHERE id = $2", [passwordHash, userId]);
}

async function ensurePlatformAdminFromEnv(user) {
  const allowlist = (process.env.PLATFORM_ADMIN_EMAILS || "")
    .split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (allowlist.includes(user.email.toLowerCase()) && !user.isPlatformAdmin) {
    await pool.query("UPDATE users SET is_platform_admin = true WHERE id = $1", [user.id]);
    return { ...user, isPlatformAdmin: true };
  }
  return user;
}

async function updateUserAvatar(userId, data, mimeType) {
  const { rows } = await pool.query(
    `UPDATE users SET avatar_data = $1, avatar_mime = $2, avatar_path = NULL WHERE id = $3 RETURNING ${USER_COLUMNS}`,
    [data, mimeType || "image/png", userId]
  );
  return rows[0];
}

/* ==================== password resets ==================== */

// A person's own theme + accent. Either may be left as-is by passing
// undefined; null clears it back to "not chosen".
async function updateUserAppearance(userId, { theme, accent, tint }) {
  const sets = [];
  const params = [];
  if (theme !== undefined) { params.push(theme); sets.push(`theme_preference = $${params.length}`); }
  if (accent !== undefined) { params.push(accent); sets.push(`accent_color = $${params.length}`); }
  if (tint !== undefined) { params.push(tint); sets.push(`accent_tint = $${params.length}`); }
  if (!sets.length) return getUserById(userId);
  params.push(userId);
  return one(
    `UPDATE users SET ${sets.join(", ")} WHERE id = $${params.length} RETURNING ${USER_COLUMNS}`,
    params
  );
}

// Reading the bytes is its own query, so the image is only ever loaded when
// someone is actually looking at it.
async function getUserAvatar(userId) {
  return one(
    `SELECT avatar_data AS "data", avatar_mime AS "mime", avatar_path AS "path" FROM users WHERE id = $1`,
    [userId]
  );
}

async function createPasswordReset({ userId, tokenHash, expiresAt }) {
  await pool.query(
    "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
    [userId, tokenHash, expiresAt]
  );
}

async function getValidPasswordReset(tokenHash) {
  return one(
    `SELECT id, user_id AS "userId", expires_at AS "expiresAt", used
     FROM password_resets WHERE token_hash = $1 AND used = false AND expires_at > now()`,
    [tokenHash]
  );
}

async function consumePasswordReset(id) {
  await pool.query("UPDATE password_resets SET used = true WHERE id = $1", [id]);
}

/* ==================== workspaces ==================== */

const slugify = (name) =>
  name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);

async function getWorkspacesForUser(userId, { includeAll = false } = {}) {
  return many(
    `SELECT w.id, w.name, w.slug, w.created_at AS "createdAt",
            wm.title, COALESCE(wm.role, 'admin') AS role,
            (wm.user_id IS NULL) AS "superAdminAccess",
            (SELECT count(*)::int FROM workspace_members m2 WHERE m2.workspace_id = w.id) AS "memberCount",
            (SELECT count(*)::int FROM tasks t WHERE t.workspace_id = w.id) AS "taskCount",
            (SELECT count(*)::int FROM projects p WHERE p.workspace_id = w.id) AS "projectCount"
     FROM workspaces w
     LEFT JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = $1
     WHERE wm.user_id IS NOT NULL OR $2::boolean
     ORDER BY w.created_at ASC`,
    [userId, includeAll]
  );
}

/* ---------------- super admin ---------------- */

// Every account, with the workspaces each belongs to. Never selects
// password hashes or avatar bytes.
async function getAllUsersWithMemberships() {
  return many(
    `SELECT u.id, u.name, u.email, u.color, u.initials, u.is_platform_admin AS "isSuperAdmin",
            u.created_at AS "createdAt",
            CASE WHEN u.avatar_data IS NOT NULL OR u.avatar_path IS NOT NULL THEN '/api/users/' || u.id || '/avatar' ELSE NULL END AS "avatarUrl",
            COALESCE(json_agg(json_build_object('workspaceId', w.id, 'workspaceName', w.name, 'role', wm.role)
                     ORDER BY w.created_at) FILTER (WHERE w.id IS NOT NULL), '[]') AS memberships
     FROM users u
     LEFT JOIN workspace_members wm ON wm.user_id = u.id
     LEFT JOIN workspaces w ON w.id = wm.workspace_id
     GROUP BY u.id
     ORDER BY u.is_platform_admin DESC, lower(u.name) ASC`
  );
}

async function countSuperAdmins() {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM users WHERE is_platform_admin = true");
  return rows[0].n;
}

async function setSuperAdmin(userId, value) {
  await pool.query("UPDATE users SET is_platform_admin = $2 WHERE id = $1", [userId, !!value]);
}

async function setWorkspaceMemberRole(workspaceId, userId, role) {
  // Same one-lead rule as the Team page.
  return setMemberRole(workspaceId, userId, role);
}

async function getWorkspaceById(id) {
  return one(`SELECT id, name, slug, created_by AS "createdBy", created_at AS "createdAt" FROM workspaces WHERE id = $1`, [id]);
}

async function renameWorkspace(id, name) {
  return one(
    `UPDATE workspaces SET name = $2 WHERE id = $1
     RETURNING id, name, slug, created_at AS "createdAt"`,
    [id, name]
  );
}

async function createWorkspace({ name, createdBy }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const base = slugify(name) || "workspace";
    let slug = base;
    let n = 1;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { rows: existing } = await client.query("SELECT 1 FROM workspaces WHERE slug = $1", [slug]);
      if (existing.length === 0) break;
      n += 1;
      slug = `${base}-${n}`;
    }
    const { rows } = await client.query(
      "INSERT INTO workspaces (name, slug, created_by) VALUES ($1, $2, $3) RETURNING id",
      [name, slug, createdBy]
    );
    const workspaceId = rows[0].id;
    await client.query(
      "INSERT INTO workspace_members (workspace_id, user_id, title, role) VALUES ($1, $2, 'Workspace Admin', 'admin')",
      [workspaceId, createdBy]
    );
    await client.query("COMMIT");
    return workspaceId;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function getMembership(workspaceId, userId) {
  return one(
    `SELECT id, title, role, tender_finance AS "tenderFinance" FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
    [workspaceId, userId]
  );
}

async function getWorkspaceMembers(workspaceId) {
  return many(
    `SELECT u.id, u.name, u.email, u.color, u.initials,
            CASE WHEN u.avatar_data IS NOT NULL OR u.avatar_path IS NOT NULL THEN '/api/users/' || u.id || '/avatar' ELSE NULL END AS "avatarUrl",
            wm.title, wm.role, wm.tender_finance AS "tenderFinance"
     FROM workspace_members wm
     JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = $1
     ORDER BY array_position(ARRAY['executive','admin','pm','ba','procurement','accounts','member'], wm.role), wm.joined_at ASC`,
    [workspaceId]
  );
}

async function countAdmins(workspaceId) {
  const { rows } = await pool.query(
    "SELECT count(*)::int AS n FROM workspace_members WHERE workspace_id = $1 AND role = 'admin'",
    [workspaceId]
  );
  return rows[0].n;
}

async function addWorkspaceMember({ workspaceId, userId, title }) {
  return one(
    `INSERT INTO workspace_members (workspace_id, user_id, title)
     VALUES ($1, $2, COALESCE($3, 'Team member'))
     ON CONFLICT (workspace_id, user_id) DO NOTHING
     RETURNING id`,
    [workspaceId, userId, title]
  );
}

async function updateMemberTitle(workspaceId, userId, title) {
  await pool.query("UPDATE workspace_members SET title = $1 WHERE workspace_id = $2 AND user_id = $3", [title, workspaceId, userId]);
}

async function setMemberRole(workspaceId, userId, role) {
  await pool.query("UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND user_id = $2", [workspaceId, userId, role]);
}

/* ==================== invites ==================== */

async function createInvite({ workspaceId, email, invitedBy }) {
  const { rows } = await pool.query(
    `INSERT INTO workspace_invites (workspace_id, email, invited_by)
     VALUES ($1, lower($2), $3)
     ON CONFLICT (workspace_id, email) DO UPDATE SET invited_by = EXCLUDED.invited_by
     RETURNING id, workspace_id AS "workspaceId", email`,
    [workspaceId, email, invitedBy]
  );
  return rows[0];
}

async function getPendingInvitesForEmail(email) {
  return many(
    `SELECT id, workspace_id AS "workspaceId", email FROM workspace_invites
     WHERE lower(email) = lower($1) AND accepted_at IS NULL`,
    [email]
  );
}

async function acceptInvite(inviteId, userId) {
  const { rows } = await pool.query(
    `UPDATE workspace_invites SET accepted_at = now() WHERE id = $1 RETURNING workspace_id AS "workspaceId"`,
    [inviteId]
  );
  const invite = rows[0];
  if (invite) {
    const user = await getUserById(userId);
    await addWorkspaceMember({ workspaceId: invite.workspaceId, userId, title: user?.defaultTitle || null });
  }
  return invite;
}

/* ==================== projects ==================== */

async function getProjectsForWorkspace(workspaceId) {
  return many(
    `SELECT p.id, p.name, p.description, to_char(p.deadline, 'YYYY-MM-DD') AS deadline,
            to_char(COALESCE(p.start_date, p.created_at::date), 'YYYY-MM-DD') AS "startDate",
            (p.start_date IS NOT NULL) AS "hasExplicitStartDate",
            p.completed_at AS "completedAt", p.completed_by AS "completedBy",
            p.created_by AS "createdBy", p.created_at AS "createdAt",
            p.lead_id AS "leadId", u.name AS "leadName", u.color AS "leadColor", u.initials AS "leadInitials",
            p.position AS "position", p.identifier, p.folder_id AS "folderId",
            p.client_name AS "clientName", p.project_type AS "projectType", p.status, p.health,
            p.contract_ref AS "contractRef", p.currency,
            ARRAY(SELECT pm.user_id FROM project_members pm WHERE pm.project_id = p.id) AS "memberIds",
            (SELECT count(*)::int FROM tasks t WHERE t.project_id = p.id) AS "taskCount",
            (SELECT count(*)::int FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS "doneCount"
     FROM projects p
     LEFT JOIN users u ON u.id = p.lead_id
     WHERE p.workspace_id = $1 ORDER BY p.position ASC NULLS LAST, lower(p.name) ASC`,
    [workspaceId]
  );
}

async function getProjectById(id) {
  return one(
    `SELECT p.id, p.workspace_id AS "workspaceId", p.name, p.description, to_char(p.deadline, 'YYYY-MM-DD') AS deadline,
            to_char(COALESCE(p.start_date, p.created_at::date), 'YYYY-MM-DD') AS "startDate",
            (p.start_date IS NOT NULL) AS "hasExplicitStartDate",
            p.completed_at AS "completedAt", p.completed_by AS "completedBy",
            p.created_by AS "createdBy", p.created_at AS "createdAt",
            p.lead_id AS "leadId", u.name AS "leadName", u.color AS "leadColor", u.initials AS "leadInitials",
            p.client_name AS "clientName", p.project_type AS "projectType", p.status, p.health,
            p.contract_ref AS "contractRef", p.currency,
            ARRAY(SELECT pm.user_id FROM project_members pm WHERE pm.project_id = p.id) AS "memberIds",
            p.identifier
     FROM projects p
     LEFT JOIN users u ON u.id = p.lead_id
     WHERE p.id = $1`,
    [id]
  );
}

async function setProjectLead(projectId, leadId) {
  const { rows } = await pool.query(
    `UPDATE projects SET lead_id = $2 WHERE id = $1 RETURNING id`,
    [projectId, leadId]
  );
  if (!rows[0]) return null;
  return getProjectById(projectId);
}

async function updateProject(projectId, patch = {}) {
  const columnMap = {
    name: "name", description: "description", deadline: "deadline", startDate: "start_date",
    clientName: "client_name", projectType: "project_type", status: "status", health: "health", contractRef: "contract_ref",
  };
  const textColumns = new Set(["description", "clientName", "contractRef"]);
  const fields = [];
  const values = [];
  let i = 1;
  for (const [key, col] of Object.entries(columnMap)) {
    if (patch[key] === undefined) continue;
    fields.push(`${col} = $${i++}`);
    // Empty string is a meaningful "cleared" value for description, but for
    // the two date columns it has to become NULL or Postgres rejects it.
    const value = patch[key];
    values.push(textColumns.has(key) ? (value || "") : (value || null));
  }
  if (fields.length === 0) return getProjectById(projectId);
  values.push(projectId);

  const { rows } = await pool.query(
    `UPDATE projects SET ${fields.join(", ")} WHERE id = $${i} RETURNING id`,
    values
  );
  if (!rows[0]) return null;
  return getProjectById(projectId);
}

async function reorderProjects(workspaceId, orderedIds) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (let i = 0; i < orderedIds.length; i++) {
      await client.query(
        "UPDATE projects SET position = $1 WHERE id = $2 AND workspace_id = $3",
        [i, orderedIds[i], workspaceId]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return getProjectsForWorkspace(workspaceId);
}

async function createProject({ workspaceId, name, description, deadline, startDate, createdBy, memberIds, clientName, projectType, contractRef, health }) {
  const { rows } = await pool.query(
    `INSERT INTO projects (workspace_id, name, description, deadline, start_date, created_by, client_name, project_type, contract_ref, health)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, 'new_development'), $9, COALESCE($10, 'not_assessed'))
     RETURNING id, workspace_id AS "workspaceId", name, description, to_char(deadline, 'YYYY-MM-DD') AS deadline,
               to_char(COALESCE(start_date, created_at::date), 'YYYY-MM-DD') AS "startDate",
               completed_at AS "completedAt", created_by AS "createdBy", created_at AS "createdAt"`,
    [workspaceId, name, description || "", deadline || null, startDate || null, createdBy,
      clientName || "", projectType || null, contractRef || "", health || null]
  );
  const project = rows[0];

  // Always include the creator, plus whichever teammates were picked at
  // creation time (deduplicated — ON CONFLICT DO NOTHING covers repeats).
  const ids = new Set([createdBy, ...(memberIds || [])]);
  for (const userId of ids) {
    await pool.query("INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [project.id, userId]);
  }

  return project;
}

async function getOrCreateGeneralProject(workspaceId, createdBy) {
  const existing = await pool.query(
    `SELECT id FROM projects WHERE workspace_id = $1 AND name = 'General' ORDER BY created_at ASC LIMIT 1`,
    [workspaceId]
  );
  if (existing.rows[0]) return existing.rows[0].id;
  const project = await createProject({
    workspaceId, name: "General", description: "Tasks not tied to a specific project.",
    deadline: null, startDate: null, createdBy, memberIds: [],
  });
  return project.id;
}

async function getProjectMembers(projectId) {
  return many(
    `SELECT u.id, u.name, u.color, u.initials,
            CASE WHEN u.avatar_data IS NOT NULL OR u.avatar_path IS NOT NULL THEN '/api/users/' || u.id || '/avatar' ELSE NULL END AS "avatarUrl",
            wm.title, wm.role, pm.added_at AS "addedAt"
     FROM project_members pm
     JOIN users u ON u.id = pm.user_id
     LEFT JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = (SELECT workspace_id FROM projects WHERE id = $1)
     WHERE pm.project_id = $1
     ORDER BY array_position(ARRAY['executive','admin','pm','ba','accounts','member'], wm.role), u.name ASC`,
    [projectId]
  );
}

async function addProjectMember(projectId, userId) {
  await pool.query("INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [projectId, userId]);
  return getProjectMembers(projectId);
}

async function removeProjectMember(projectId, userId) {
  await pool.query("DELETE FROM project_members WHERE project_id = $1 AND user_id = $2", [projectId, userId]);
  return getProjectMembers(projectId);
}

async function deleteProject(id) {
  await pool.query("DELETE FROM projects WHERE id = $1", [id]); // cascades to tasks/subtasks
}

async function setProjectComplete(id, completedBy, isComplete) {
  const { rows } = await pool.query(
    `UPDATE projects SET completed_at = $2, completed_by = $3 WHERE id = $1
     RETURNING id, workspace_id AS "workspaceId", name, description, to_char(deadline, 'YYYY-MM-DD') AS deadline,
               completed_at AS "completedAt", completed_by AS "completedBy", created_by AS "createdBy", created_at AS "createdAt"`,
    [id, isComplete ? new Date() : null, isComplete ? completedBy : null]
  );
  return rows[0];
}

/* ==================== project milestones (multiple, sequenced, with links) ==================== */

const MILESTONE_LINK_SELECT = `
  SELECT id, milestone_id AS "milestoneId", label, url, position, created_at AS "createdAt"
  FROM milestone_links
`;

async function getMilestones(projectId) {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", title, description, to_char(target_date, 'YYYY-MM-DD') AS "targetDate",
            position, created_by AS "createdBy", updated_at AS "updatedAt"
     FROM project_milestones WHERE project_id = $1 ORDER BY position ASC, updated_at ASC`,
    [projectId]
  );
  const ids = rows.map((r) => r.id);
  const links = await pool.query(`${MILESTONE_LINK_SELECT} WHERE milestone_id = ANY($1) ORDER BY position ASC, created_at ASC`, [ids]);
  const attachments = await pool.query(`${MILESTONE_ATTACHMENT_SELECT} WHERE a.milestone_id = ANY($1) ORDER BY a.created_at ASC`, [ids]);
  return rows.map((m) => ({
    ...m,
    links: links.rows.filter((l) => l.milestoneId === m.id),
    attachments: attachments.rows.filter((a) => a.milestoneId === m.id),
  }));
}

async function getWorkspaceMilestones(workspaceId) {
  const { rows } = await pool.query(
    `SELECT m.id, m.project_id AS "projectId", m.title, m.description,
            to_char(m.target_date, 'YYYY-MM-DD') AS "targetDate", m.position,
            m.created_by AS "createdBy", cu.name AS "createdByName", m.updated_at AS "updatedAt",
            p.name AS "projectName", p.completed_at AS "projectCompletedAt", p.lead_id AS "projectLeadId"
     FROM project_milestones m
     JOIN projects p ON p.id = m.project_id
     LEFT JOIN users cu ON cu.id = m.created_by
     WHERE p.workspace_id = $1
     ORDER BY m.target_date DESC NULLS LAST, m.updated_at DESC`,
    [workspaceId]
  );
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const links = await pool.query(`${MILESTONE_LINK_SELECT} WHERE milestone_id = ANY($1) ORDER BY position ASC, created_at ASC`, [ids]);
  const attachments = await pool.query(`${MILESTONE_ATTACHMENT_SELECT} WHERE a.milestone_id = ANY($1) ORDER BY a.created_at ASC`, [ids]);
  return rows.map((m) => ({
    ...m,
    links: links.rows.filter((l) => l.milestoneId === m.id),
    attachments: attachments.rows.filter((a) => a.milestoneId === m.id),
  }));
}

async function moveMilestoneToProject(id, projectId) {
  const { rows: posRows } = await pool.query("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM project_milestones WHERE project_id = $1", [projectId]);
  await pool.query("UPDATE project_milestones SET project_id = $2, position = $3, updated_at = now() WHERE id = $1", [id, projectId, posRows[0].next]);
}

async function getMilestoneById(id) {
  return one(
    `SELECT id, project_id AS "projectId", title, description, to_char(target_date, 'YYYY-MM-DD') AS "targetDate",
            position, created_by AS "createdBy", updated_at AS "updatedAt"
     FROM project_milestones WHERE id = $1`,
    [id]
  );
}

async function createMilestone({ projectId, title, description, targetDate, createdBy }) {
  const { rows: posRows } = await pool.query("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM project_milestones WHERE project_id = $1", [projectId]);
  const { rows } = await pool.query(
    `INSERT INTO project_milestones (project_id, title, description, target_date, position, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, project_id AS "projectId", title, description, to_char(target_date, 'YYYY-MM-DD') AS "targetDate", position, created_by AS "createdBy", updated_at AS "updatedAt"`,
    [projectId, title, description || "", targetDate || null, posRows[0].next, createdBy]
  );
  return { ...rows[0], links: [], attachments: [] };
}

async function updateMilestone(id, { title, description, targetDate }) {
  const { rows } = await pool.query(
    `UPDATE project_milestones SET title = $2, description = $3, target_date = $4, updated_at = now()
     WHERE id = $1
     RETURNING id, project_id AS "projectId", title, description, to_char(target_date, 'YYYY-MM-DD') AS "targetDate", position, created_by AS "createdBy", updated_at AS "updatedAt"`,
    [id, title, description || "", targetDate || null]
  );
  return rows[0];
}

async function deleteMilestoneById(id) {
  await pool.query("DELETE FROM project_milestones WHERE id = $1", [id]);
}

// Move a milestone up or down in the sequence by swapping positions with its neighbor.
async function reorderMilestone(id, direction) {
  const milestone = await getMilestoneById(id);
  if (!milestone) return null;
  const cmp = direction === "up" ? "<" : ">";
  const order = direction === "up" ? "DESC" : "ASC";
  const { rows: neighborRows } = await pool.query(
    `SELECT id, position FROM project_milestones WHERE project_id = $1 AND position ${cmp} $2 ORDER BY position ${order} LIMIT 1`,
    [milestone.projectId, milestone.position]
  );
  const neighbor = neighborRows[0];
  if (!neighbor) return getMilestones(milestone.projectId);
  await pool.query("UPDATE project_milestones SET position = $2 WHERE id = $1", [milestone.id, neighbor.position]);
  await pool.query("UPDATE project_milestones SET position = $2 WHERE id = $1", [neighbor.id, milestone.position]);
  return getMilestones(milestone.projectId);
}

async function addMilestoneLink({ milestoneId, label, url, createdBy }) {
  const { rows: posRows } = await pool.query("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM milestone_links WHERE milestone_id = $1", [milestoneId]);
  const { rows } = await pool.query(
    `INSERT INTO milestone_links (milestone_id, label, url, position, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, milestone_id AS "milestoneId", label, url, position, created_at AS "createdAt"`,
    [milestoneId, label, url, posRows[0].next, createdBy]
  );
  return rows[0];
}

async function deleteMilestoneLink(id) {
  await pool.query("DELETE FROM milestone_links WHERE id = $1", [id]);
}

const MILESTONE_ATTACHMENT_SELECT = `
  SELECT a.id, a.milestone_id AS "milestoneId", a.uploaded_by AS "uploadedBy", a.file_name AS "fileName",
         a.mime_type AS "mimeType", a.size_bytes AS "sizeBytes", a.created_at AS "createdAt",
         u.name AS "uploaderName"
  FROM milestone_attachments a LEFT JOIN users u ON u.id = a.uploaded_by
`;

async function getAttachmentsForMilestone(milestoneId) {
  return many(`${MILESTONE_ATTACHMENT_SELECT} WHERE a.milestone_id = $1 ORDER BY a.created_at ASC`, [milestoneId]);
}

async function getMilestoneAttachmentById(id) {
  return one(
    `SELECT id, milestone_id AS "milestoneId", uploaded_by AS "uploadedBy", file_name AS "fileName",
            mime_type AS "mimeType", size_bytes AS "sizeBytes", storage_path AS "storagePath", created_at AS "createdAt"
     FROM milestone_attachments WHERE id = $1`,
    [id]
  );
}

async function addMilestoneAttachment({ milestoneId, uploadedBy, fileName, mimeType, sizeBytes, storagePath }) {
  const { rows } = await pool.query(
    `INSERT INTO milestone_attachments (milestone_id, uploaded_by, file_name, mime_type, size_bytes, storage_path)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [milestoneId, uploadedBy, fileName, mimeType, sizeBytes, storagePath]
  );
  const list = await getAttachmentsForMilestone(milestoneId);
  return list.find((a) => a.id === rows[0].id);
}

async function deleteMilestoneAttachment(id) {
  const a = await getMilestoneAttachmentById(id);
  if (!a) return null;
  await pool.query("DELETE FROM milestone_attachments WHERE id = $1", [id]);
  return a;
}

/* ==================== tasks (project-scoped) ==================== */

const TASK_SELECT = `
  SELECT
    t.id, t.title, t.description, t.meeting_notes AS "meetingNotes", t.status, t.priority,
    t.assignee_id AS "assigneeId", t.assignee_2_id AS "assignee2Id", MAX(a2.name) AS "assignee2Name",
    t.created_by AS "createdBy",
    -- Who gave you this piece of work. Surfaced because a task can be
    -- created by any team member, and "who asked me to do this?" was
    -- unanswerable from the board without opening the record.
    MAX(cu.name) AS "createdByName",
    t.workspace_id AS "workspaceId", t.project_id AS "projectId", MAX(p.name) AS "projectName",
    -- Work-item ID ("PORK-12") and sub-task structure. See schema.sql.
    t.sequence_id AS "sequenceId", MAX(p.identifier) AS "projectIdentifier",
    t.parent_id AS "parentId", t.board_position AS "boardPosition",
    (SELECT count(*)::int FROM tasks c WHERE c.parent_id = t.id) AS "childCount",
    (SELECT count(*)::int FROM tasks c WHERE c.parent_id = t.id AND c.status = 'done') AS "childDoneCount",
    to_char(t.due, 'YYYY-MM-DD') AS due,
    to_char(t.due_time, 'HH24:MI') AS "dueTime",
    to_char(t.end_time, 'HH24:MI') AS "endTime",
    to_char(t.reminder_from, 'YYYY-MM-DD') AS "reminderFrom",
    t.recurrence, t.recurrence_parent_id AS "recurrenceParentId",
    COALESCE(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(t.recurrence_exdates) d), '{}') AS "exDates",
    t.created_at AS "createdAt", t.completed_at AS "completedAt", t.updated_at AS "updatedAt",
    (SELECT count(*)::int FROM task_attachments a WHERE a.task_id = t.id) AS "attachmentCount",
    (SELECT count(*)::int FROM task_reminders tr WHERE tr.task_id = t.id) AS "reminderCount",
    (SELECT count(*)::int FROM task_comments tc WHERE tc.task_id = t.id) AS "commentCount",
    (SELECT tc.body FROM task_comments tc WHERE tc.task_id = t.id ORDER BY tc.created_at DESC LIMIT 1) AS "lastCommentBody",
    (SELECT cu.name FROM task_comments tc JOIN users cu ON cu.id = tc.user_id WHERE tc.task_id = t.id ORDER BY tc.created_at DESC LIMIT 1) AS "lastCommentAuthor"
  FROM tasks t
  LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN users cu ON cu.id = t.created_by
  LEFT JOIN users a2 ON a2.id = t.assignee_2_id
`;

// restrictToUserId: pass a user id to only return tasks assigned to them
// (used for the 'member' role, enforced server-side, not just hidden in the UI).
async function getTasks(projectId, restrictToUserId) {
  const params = [projectId];
  let where = "t.project_id = $1";
  if (restrictToUserId) {
    params.push(restrictToUserId);
    where += ` AND t.assignee_id = $${params.length}`;
  }
  return many(`${TASK_SELECT} WHERE ${where} GROUP BY t.id ORDER BY t.created_at ASC`, params);
}

async function getAllTasksForWorkspace(workspaceId) {
  return many(
    `${TASK_SELECT} WHERE t.workspace_id = $1 GROUP BY t.id ORDER BY t.created_at ASC`,
    [workspaceId]
  );
}

async function getTaskById(id) {
  return one(`${TASK_SELECT} WHERE t.id = $1 GROUP BY t.id`, [id]);
}

async function createTask(data) {
  const client = await pool.connect();
  let taskId;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO tasks (title, description, meeting_notes, status, priority, assignee_id, assignee_2_id, created_by, due, due_time, end_time, workspace_id, project_id, recurrence, recurrence_parent_id, parent_id, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, CASE WHEN $4 = 'done' THEN now() ELSE NULL END)
       RETURNING id`,
      [
        data.title, data.description || "", data.meetingNotes || "", data.status || "todo", data.priority || "medium",
        data.assigneeId, data.assignee2Id || null, data.createdBy || null, data.due || null, data.dueTime || null, data.endTime || null,
        data.workspaceId, data.projectId,
        data.recurrence ? JSON.stringify(data.recurrence) : null, data.recurrenceParentId || null,
        data.parentId || null,
      ]
    );
    taskId = rows[0].id;
    const links = data.links || [];
    for (const l of links) {
      if (!l.url) continue;
      await client.query(
        `INSERT INTO task_links (task_id, added_by, label, url) VALUES ($1, $2, $3, $4)`,
        [taskId, data.createdBy || null, l.label || l.url, l.url]
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return getTaskById(taskId);
}

async function updateTask(id, patch) {
  const before = await getTaskById(id);
  if (!before) return null;

  const fields = [];
  const values = [];
  let i = 1;
  const columnMap = { title: "title", description: "description", meetingNotes: "meeting_notes", status: "status", priority: "priority", assigneeId: "assignee_id", assignee2Id: "assignee_2_id", due: "due", dueTime: "due_time", endTime: "end_time", projectId: "project_id", reminderFrom: "reminder_from", boardPosition: "board_position" };
  for (const [key, col] of Object.entries(columnMap)) {
    if (patch[key] !== undefined) {
      fields.push(`${col} = $${i++}`);
      values.push(patch[key]);
    }
  }
  if (patch.recurrence !== undefined) {
    fields.push(`recurrence = $${i++}`);
    values.push(patch.recurrence ? JSON.stringify(patch.recurrence) : null);
  }
  if (patch.status && patch.status !== before.status) {
    fields.push(patch.status === "done" ? "completed_at = now()" : "completed_at = NULL");
  }
  if (patch.due !== undefined && patch.due !== before.due) {
    fields.push("due_reminder_sent = false");
  }
  fields.push("updated_at = now()");
  values.push(id);

  await pool.query(`UPDATE tasks SET ${fields.join(", ")} WHERE id = $${i}`, values);
  const task = await getTaskById(id);
  return { task, prevStatus: before.status, prevAssignee: before.assigneeId, before };
}

async function deleteTask(id) {
  await pool.query("DELETE FROM tasks WHERE id = $1", [id]); // sub-tasks cascade
}

async function moveChildrenToProject(parentId, projectId) {
  await pool.query("UPDATE tasks SET project_id = $2, updated_at = now() WHERE parent_id = $1", [parentId, projectId]);
}

// A parent task is done once all its sub-tasks are. `open` says whether the
// change that triggered this left open work behind (a sub-task reopened or
// added); only that reopens the parent, so an unrelated edit never undoes a
// manual "done". Projects are never closed automatically: closure is a
// separate decision (BRD Appendix A.1).
async function rollUpParent(parentId, open, actorId) {
  if (!parentId) return false;
  const r = open
    ? await pool.query(
        "UPDATE tasks SET status = 'in_progress', completed_at = NULL, updated_at = now() WHERE id = $1 AND status = 'done' RETURNING id",
        [parentId]
      )
    : await pool.query(
        `UPDATE tasks p SET status = 'done', completed_at = now(), updated_at = now()
          WHERE p.id = $1 AND p.status <> 'done'
            AND EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id = p.id)
            AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id = p.id AND c.status <> 'done')
          RETURNING id`,
        [parentId]
      );
  if (!r.rowCount) return false;
  await addStatusHistory({
    taskId: parentId, from: open ? "done" : null, to: open ? "in_progress" : "done", changedBy: actorId,
    reason: open ? "A sub-task was reopened or added" : "All sub-tasks completed",
  });
  return true;
}

async function countOpenChildren(taskId) {
  const row = await one("SELECT count(*)::int AS n FROM tasks WHERE parent_id = $1 AND status <> 'done'", [taskId]);
  return row.n;
}

// Saves a board column's order: each id gets its index. Only the ids given
// are touched, so cards hidden by a filter keep their place.
async function setBoardOrder(workspaceId, ids) {
  await pool.query(
    `UPDATE tasks t SET board_position = o.idx
       FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, idx)
      WHERE t.id = o.id AND t.workspace_id = $1`,
    [workspaceId, ids]
  );
}

/* ==================== task status history ==================== */

async function addStatusHistory({ taskId, from, to, reason, changedBy }) {
  await pool.query(
    "INSERT INTO task_status_history (task_id, from_status, to_status, reason, changed_by) VALUES ($1, $2, $3, $4, $5)",
    [taskId, from || null, to, reason || "", changedBy || null]
  );
}

async function getStatusHistory(taskId) {
  return many(
    `SELECT h.id, h.from_status AS "fromStatus", h.to_status AS "toStatus", h.reason, h.created_at AS "createdAt",
            h.changed_by AS "changedBy", u.name AS "changedByName"
     FROM task_status_history h LEFT JOIN users u ON u.id = h.changed_by
     WHERE h.task_id = $1 ORDER BY h.created_at ASC`,
    [taskId]
  );
}

// The people who run a project's work and are told when it moves: its PM
// (lead_id) and the PMs/BAs on its team.
async function getProjectPlannerIds(projectId) {
  const rows = await many(
    `SELECT p.lead_id AS id FROM projects p WHERE p.id = $1 AND p.lead_id IS NOT NULL
     UNION
     SELECT pm.user_id FROM project_members pm
       JOIN projects p ON p.id = pm.project_id
       JOIN workspace_members wm ON wm.user_id = pm.user_id AND wm.workspace_id = p.workspace_id
      WHERE pm.project_id = $1 AND wm.role IN ('pm', 'ba')`,
    [projectId]
  );
  return rows.map((r) => r.id);
}

/* ==================== recurring activities ==================== */

// Every series head that still has dates left to generate. Excludes rules
// that have already run past their end date — nothing to do for those.
async function getActiveRecurringHeads() {
  return many(
    `SELECT t.id, t.title, t.description, t.priority, t.assignee_id AS "assigneeId",
            t.assignee_2_id AS "assignee2Id",
            t.created_by AS "createdBy", t.workspace_id AS "workspaceId", t.project_id AS "projectId",
            to_char(t.due, 'YYYY-MM-DD') AS due, to_char(t.due_time, 'HH24:MI') AS "dueTime",
            to_char(t.end_time, 'HH24:MI') AS "endTime",
            t.recurrence,
            COALESCE(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(t.recurrence_exdates) d), '{}') AS "exDates"
     FROM tasks t
     WHERE t.recurrence IS NOT NULL
       AND t.recurrence_parent_id IS NULL
       AND t.due IS NOT NULL
       AND (t.recurrence->>'until' IS NULL OR (t.recurrence->>'until')::date >= current_date)`
  );
}

// Dates already taken by this series (the head's own date included), so the
// generator only inserts what's genuinely missing.
async function getSeriesOccurrenceDates(headId) {
  const { rows } = await pool.query(
    `SELECT to_char(due, 'YYYY-MM-DD') AS due FROM tasks
     WHERE due IS NOT NULL AND (id = $1 OR recurrence_parent_id = $1)`,
    [headId]
  );
  return rows.map((r) => r.due);
}

async function createRecurrenceOccurrence(head, due) {
  // ON CONFLICT keeps two overlapping sweeps from creating the same date twice.
  const row = await one(
    `INSERT INTO tasks (title, description, status, priority, assignee_id, assignee_2_id, created_by, due, due_time, end_time,
                        workspace_id, project_id, recurrence_parent_id)
     VALUES ($1, $2, 'todo', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (recurrence_parent_id, due) WHERE recurrence_parent_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      head.title, head.description || "", head.priority || "medium", head.assigneeId, head.assignee2Id || null, head.createdBy || null,
      due, head.dueTime || null, head.endTime || null, head.workspaceId, head.projectId, head.id,
    ]
  );
  return row ? getTaskById(row.id) : null;
}

async function deleteUntouchedFutureOccurrences(headId, fromDate) {
  const { rows } = await pool.query(
    `DELETE FROM tasks t
     WHERE t.recurrence_parent_id = $1
       AND t.due > $2
       AND t.status = 'todo'
       AND NOT EXISTS (SELECT 1 FROM task_comments c WHERE c.task_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM task_attachments a WHERE a.task_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM subtasks s WHERE s.task_id = t.id AND s.done)
     RETURNING t.id`,
    [headId, fromDate]
  );
  return rows.length;
}

async function addRecurrenceException(headId, due) {
  if (!headId || !due) return;
  await pool.query(
    `UPDATE tasks
     SET recurrence_exdates = (
       SELECT ARRAY(SELECT DISTINCT unnest(recurrence_exdates || $2::date) ORDER BY 1)
     )
     WHERE id = $1`,
    [headId, due]
  );
}

async function stopSeries(headId) {
  await pool.query(`UPDATE tasks SET recurrence = NULL, updated_at = now() WHERE id = $1`, [headId]);
}

async function promoteNextSeriesHead(headId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: heads } = await client.query(
      `SELECT recurrence, recurrence_exdates FROM tasks WHERE id = $1 AND recurrence IS NOT NULL AND recurrence_parent_id IS NULL`,
      [headId]
    );
    if (heads.length === 0) { await client.query("ROLLBACK"); return null; }

    const { rows: next } = await client.query(
      `SELECT id FROM tasks WHERE recurrence_parent_id = $1 ORDER BY due ASC NULLS LAST, created_at ASC LIMIT 1`,
      [headId]
    );
    if (next.length === 0) { await client.query("ROLLBACK"); return null; }

    const newHeadId = next[0].id;
    await client.query(
      `UPDATE tasks SET recurrence = $2, recurrence_exdates = $3, recurrence_parent_id = NULL, updated_at = now() WHERE id = $1`,
      [newHeadId, heads[0].recurrence, heads[0].recurrence_exdates || []]
    );
    await client.query(
      `UPDATE tasks SET recurrence_parent_id = $2 WHERE recurrence_parent_id = $1 AND id <> $2`,
      [headId, newHeadId]
    );
    await client.query("COMMIT");
    return newHeadId;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

const ATTACHMENT_SELECT = `
  SELECT a.id, a.task_id AS "taskId", a.uploaded_by AS "uploadedBy", a.file_name AS "fileName",
         a.mime_type AS "mimeType", a.size_bytes AS "sizeBytes", a.created_at AS "createdAt",
         u.name AS "uploaderName"
  FROM task_attachments a
  LEFT JOIN users u ON u.id = a.uploaded_by
`;

async function getAttachmentsForTask(taskId) {
  return many(`${ATTACHMENT_SELECT} WHERE a.task_id = $1 ORDER BY a.created_at ASC`, [taskId]);
}

async function getAttachmentById(id) {
  return one(
    `SELECT id, task_id AS "taskId", uploaded_by AS "uploadedBy", file_name AS "fileName",
            mime_type AS "mimeType", size_bytes AS "sizeBytes", storage_path AS "storagePath", created_at AS "createdAt"
     FROM task_attachments WHERE id = $1`,
    [id]
  );
}

async function addAttachment({ taskId, uploadedBy, fileName, mimeType, sizeBytes, storagePath }) {
  const { rows } = await pool.query(
    `INSERT INTO task_attachments (task_id, uploaded_by, file_name, mime_type, size_bytes, storage_path)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [taskId, uploadedBy, fileName, mimeType, sizeBytes, storagePath]
  );
  const attachments = await getAttachmentsForTask(taskId);
  return attachments.find((a) => a.id === rows[0].id);
}

async function deleteAttachment(id) {
  const attachment = await getAttachmentById(id);
  if (!attachment) return null;
  await pool.query("DELETE FROM task_attachments WHERE id = $1", [id]);
  return attachment; // caller unlinks the file on disk using storagePath
}

/* ==================== workspace-wide workload (not project-scoped) ==================== */

async function getWorkspaceWorkload(workspaceId) {
  return many(
    `SELECT u.id, u.name, u.color,
            count(t.id) FILTER (WHERE t.status != 'done')::int AS active,
            count(t.id) FILTER (WHERE t.status = 'done')::int AS shipped,
            count(t.id)::int AS total
     FROM workspace_members wm
     JOIN users u ON u.id = wm.user_id
     LEFT JOIN tasks t ON t.assignee_id = u.id AND t.workspace_id = wm.workspace_id
     WHERE wm.workspace_id = $1
     GROUP BY u.id, u.name, u.color
     ORDER BY u.name`,
    [workspaceId]
  );
}

/* ==================== remove member ==================== */

async function removeMember(workspaceId, userId) {
  await pool.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [workspaceId, userId]);
}

const NOTIF_SELECT = `SELECT id, user_id AS "userId", type, task_id AS "taskId", task_title AS "taskTitle", workspace_id AS "workspaceId", message, read, created_at AS "createdAt" FROM notifications`;

/* ==================== due-soon reminders ==================== */

// Tasks due in exactly 2 days that haven't been reminded about yet and
// aren't already done. Used by the reminder sweep in index.js.
async function getTasksDueInTwoDays() {
  return many(
    `SELECT t.id, t.title, t.assignee_id AS "assigneeId", t.workspace_id AS "workspaceId", t.project_id AS "projectId"
     FROM tasks t
     WHERE t.status != 'done' AND t.due_reminder_sent = false
       AND t.due = (current_date + interval '2 days')::date`
  );
}

async function markDueReminderSent(taskId) {
  await pool.query("UPDATE tasks SET due_reminder_sent = true WHERE id = $1", [taskId]);
}

/* ==================== notifications ==================== */

async function getNotificationsForUser(userId) {
  return many(`${NOTIF_SELECT} WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`, [userId]);
}

async function createNotification({ userId, type, taskId, taskTitle, workspaceId, message }) {
  const { rows } = await pool.query(
    `INSERT INTO notifications (user_id, type, task_id, task_title, workspace_id, message)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, user_id AS "userId", type, task_id AS "taskId", task_title AS "taskTitle", workspace_id AS "workspaceId", message, read, created_at AS "createdAt"`,
    [userId, type, taskId || null, taskTitle || null, workspaceId || null, message]
  );
  return rows[0];
}

async function markNotificationRead(id, userId) {
  return one(
    `UPDATE notifications SET read = true WHERE id = $1 AND user_id = $2
     RETURNING id, user_id AS "userId", type, task_id AS "taskId", task_title AS "taskTitle", workspace_id AS "workspaceId", message, read, created_at AS "createdAt"`,
    [id, userId]
  );
}

async function markAllRead(userId) {
  await pool.query("UPDATE notifications SET read = true WHERE user_id = $1", [userId]);
}

/* ==================== task comments (flat, chronological) ==================== */

const COMMENT_SELECT = `
  SELECT c.id, c.task_id AS "taskId", c.user_id AS "userId", c.body, c.created_at AS "createdAt",
         u.name AS "userName", u.color AS "userColor", u.initials AS "userInitials",
         CASE WHEN u.avatar_data IS NOT NULL OR u.avatar_path IS NOT NULL THEN '/api/users/' || u.id || '/avatar' ELSE NULL END AS "userAvatarUrl"
  FROM task_comments c
  LEFT JOIN users u ON u.id = c.user_id
`;

async function getCommentsForTask(taskId) {
  return many(`${COMMENT_SELECT} WHERE c.task_id = $1 ORDER BY c.created_at ASC`, [taskId]);
}

async function addComment({ taskId, userId, body }) {
  const { rows } = await pool.query(
    "INSERT INTO task_comments (task_id, user_id, body) VALUES ($1, $2, $3) RETURNING id",
    [taskId, userId, body]
  );
  const comments = await getCommentsForTask(taskId);
  return comments.find((c) => c.id === rows[0].id);
}

/* ==================== project documents (reference files, not task-specific) ==================== */

const DOCUMENT_SELECT = `
  SELECT d.id, d.project_id AS "projectId", d.uploaded_by AS "uploadedBy", d.file_name AS "fileName",
         d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes", d.created_at AS "createdAt",
         d.storage_path AS "storagePath",
         u.name AS "uploaderName"
  FROM project_documents d
  LEFT JOIN users u ON u.id = d.uploaded_by
`;

async function getDocumentsForProject(projectId) {
  return many(`${DOCUMENT_SELECT} WHERE d.project_id = $1 ORDER BY d.created_at DESC`, [projectId]);
}

async function getDocumentById(id) {
  return one(
    `SELECT id, project_id AS "projectId", uploaded_by AS "uploadedBy", file_name AS "fileName",
            mime_type AS "mimeType", size_bytes AS "sizeBytes", storage_path AS "storagePath", created_at AS "createdAt"
     FROM project_documents WHERE id = $1`,
    [id]
  );
}

async function addDocument({ projectId, uploadedBy, fileName, mimeType, sizeBytes, storagePath }) {
  const { rows } = await pool.query(
    `INSERT INTO project_documents (project_id, uploaded_by, file_name, mime_type, size_bytes, storage_path)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [projectId, uploadedBy, fileName, mimeType, sizeBytes, storagePath]
  );
  const docs = await getDocumentsForProject(projectId);
  return docs.find((d) => d.id === rows[0].id);
}

async function deleteDocument(id) {
  const doc = await getDocumentById(id);
  if (!doc) return null;
  await pool.query("DELETE FROM project_documents WHERE id = $1", [id]);
  return doc;
}

async function getTaskFilesForProject(projectId) {
  return many(
    `SELECT a.id, a.task_id AS "taskId", t.title AS "taskTitle", a.file_name AS "fileName",
            a.mime_type AS "mimeType", a.size_bytes AS "sizeBytes", a.storage_path AS "storagePath",
            a.created_at AS "createdAt", a.uploaded_by AS "uploadedBy", u.name AS "uploaderName"
     FROM task_attachments a
     JOIN tasks t ON t.id = a.task_id
     LEFT JOIN users u ON u.id = a.uploaded_by
     WHERE t.project_id = $1
     ORDER BY a.created_at DESC`,
    [projectId]
  );
}

async function getTaskLinksForProject(projectId) {
  return many(
    `SELECT l.id, l.task_id AS "taskId", t.title AS "taskTitle", l.label, l.url,
            l.created_at AS "createdAt", l.added_by AS "addedBy", u.name AS "adderName"
     FROM task_links l
     JOIN tasks t ON t.id = l.task_id
     LEFT JOIN users u ON u.id = l.added_by
     WHERE t.project_id = $1
     ORDER BY l.created_at DESC`,
    [projectId]
  );
}

/* ==================== task links (external URLs) ==================== */

const LINK_SELECT = `
  SELECT l.id, l.task_id AS "taskId", l.added_by AS "addedBy", l.label, l.url, l.created_at AS "createdAt",
         u.name AS "adderName"
  FROM task_links l
  LEFT JOIN users u ON u.id = l.added_by
`;

async function getLinksForTask(taskId) {
  return many(`${LINK_SELECT} WHERE l.task_id = $1 ORDER BY l.created_at ASC`, [taskId]);
}

async function addLink({ taskId, addedBy, label, url }) {
  const { rows } = await pool.query(
    "INSERT INTO task_links (task_id, added_by, label, url) VALUES ($1, $2, $3, $4) RETURNING id",
    [taskId, addedBy, label, url]
  );
  const links = await getLinksForTask(taskId);
  return links.find((l) => l.id === rows[0].id);
}

async function getLinkById(id) {
  return one(`SELECT id, task_id AS "taskId" FROM task_links WHERE id = $1`, [id]);
}

async function deleteLink(id) {
  await pool.query("DELETE FROM task_links WHERE id = $1", [id]);
}

/* ==================== subtask attachments ==================== */

async function getLinksForProject(projectId) {
  return many(
    `SELECT pl.id, pl.project_id AS "projectId", pl.label, pl.url, pl.created_at AS "createdAt", u.name AS "creatorName"
     FROM project_links pl LEFT JOIN users u ON u.id = pl.created_by
     WHERE pl.project_id = $1 ORDER BY pl.created_at ASC`,
    [projectId]
  );
}
async function addProjectLink({ projectId, label, url, createdBy }) {
  const { rows } = await pool.query(
    `INSERT INTO project_links (project_id, label, url, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
    [projectId, label, url, createdBy]
  );
  const list = await getLinksForProject(projectId);
  return list.find((l) => l.id === rows[0].id);
}
async function getProjectLinkById(id) {
  return one(`SELECT id, project_id AS "projectId" FROM project_links WHERE id = $1`, [id]);
}
async function deleteProjectLink(id) {
  await pool.query("DELETE FROM project_links WHERE id = $1", [id]);
}

/* ==================== sign-in sessions ==================== */
const SESSION_SELECT = `id, user_id AS "userId", refresh_hash AS "refreshHash", prev_refresh_hash AS "prevRefreshHash",
  prev_valid_until AS "prevValidUntil", user_agent AS "userAgent", ip, created_at AS "createdAt",
  last_active_at AS "lastActiveAt", expires_at AS "expiresAt", revoked_at AS "revokedAt", revoked_reason AS "revokedReason"`;

async function createSession({ userId, refreshHash, userAgent, ip, expiresAt }) {
  return one(
    `INSERT INTO sessions (user_id, refresh_hash, user_agent, ip, expires_at) VALUES ($1, $2, $3, $4, $5) RETURNING ${SESSION_SELECT}`,
    [userId, refreshHash, (userAgent || "").slice(0, 400), (ip || "").slice(0, 64), expiresAt]
  );
}

async function getSession(id) {
  return one(`SELECT ${SESSION_SELECT} FROM sessions WHERE id = $1`, [id]);
}

// Swap in a new secret, keep the old one briefly, record when the user was
// last active. Conditional on the hash we checked, so two refreshes racing
// for the same secret can't both rotate it.
async function rotateSession(id, { fromHash, toHash, graceUntil, lastActiveAt, ip }) {
  return one(
    `UPDATE sessions SET prev_refresh_hash = refresh_hash, prev_valid_until = $4, refresh_hash = $3,
       last_active_at = GREATEST(last_active_at, $5), ip = COALESCE(NULLIF($6, ''), ip)
     WHERE id = $1 AND refresh_hash = $2 AND revoked_at IS NULL RETURNING ${SESSION_SELECT}`,
    [id, fromHash, toHash, graceUntil, lastActiveAt, (ip || "").slice(0, 64)]
  );
}

async function revokeSession(id, reason) {
  await pool.query("UPDATE sessions SET revoked_at = now(), revoked_reason = $2 WHERE id = $1 AND revoked_at IS NULL", [id, reason]);
}

// Every live session of a user except, optionally, one. Returns the ids.
async function revokeUserSessions(userId, reason, exceptId = null) {
  const { rows } = await pool.query(
    `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
     WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3) RETURNING id`,
    [userId, reason, exceptId]
  );
  return rows.map((r) => r.id);
}

async function listUserSessions(userId) {
  return many(
    `SELECT ${SESSION_SELECT} FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_active_at DESC`,
    [userId]
  );
}

// Housekeeping: drop sessions that ended more than a week ago.
async function purgeOldSessions() {
  await pool.query("DELETE FROM sessions WHERE COALESCE(revoked_at, expires_at) < now() - interval '7 days'");
}

/* ==================== meetings ==================== */
const MEETING_SELECT = `
  m.id, m.workspace_id AS "workspaceId", m.user_id AS "userId",
  to_char(m.meeting_date, 'YYYY-MM-DD') AS "date",
  to_char(m.start_time, 'HH24:MI') AS "start", to_char(m.end_time, 'HH24:MI') AS "end",
  m.title, m.location, m.notes, m.project_id AS "projectId", p.name AS "projectName",
  m.attendee_ids AS "attendeeIds", m.created_at AS "createdAt", m.updated_at AS "updatedAt"`;

// A workspace's meetings in a date range; with userId, only the ones that
// user holds or attends.
async function listMeetings(workspaceId, { from, to, userId } = {}) {
  const params = [workspaceId];
  const where = ["m.workspace_id = $1"];
  if (from) { params.push(from); where.push(`m.meeting_date >= $${params.length}`); }
  if (to) { params.push(to); where.push(`m.meeting_date <= $${params.length}`); }
  if (userId) { params.push(userId); where.push(`(m.user_id = $${params.length} OR $${params.length} = ANY(m.attendee_ids))`); }
  const { rows } = await pool.query(
    `SELECT ${MEETING_SELECT} FROM meetings m LEFT JOIN projects p ON p.id = m.project_id
     WHERE ${where.join(" AND ")} ORDER BY m.meeting_date, m.start_time, m.title`,
    params
  );
  return rows;
}

async function getMeeting(id) {
  return one(`SELECT ${MEETING_SELECT} FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE m.id = $1`, [id]);
}

async function createMeeting(m) {
  const { rows } = await pool.query(
    `INSERT INTO meetings (workspace_id, user_id, meeting_date, start_time, end_time, title, location, notes, project_id, attendee_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::uuid[]) RETURNING id`,
    [m.workspaceId, m.userId, m.date, m.start, m.end || null, m.title, m.location || "", m.notes || "", m.projectId || null, m.attendeeIds || []]
  );
  return getMeeting(rows[0].id);
}

async function updateMeeting(id, m) {
  await pool.query(
    `UPDATE meetings SET meeting_date = $2, start_time = $3, end_time = $4, title = $5, location = $6, notes = $7,
       project_id = $8, attendee_ids = $9::uuid[], updated_at = now() WHERE id = $1`,
    [id, m.date, m.start, m.end || null, m.title, m.location || "", m.notes || "", m.projectId || null, m.attendeeIds || []]
  );
  return getMeeting(id);
}

async function deleteMeeting(id) {
  await pool.query("DELETE FROM meetings WHERE id = $1", [id]);
}

/* ==================== holidays ==================== */

async function getHolidays(workspaceId) {
  return many(
    `SELECT id, workspace_id AS "workspaceId", to_char(date, 'YYYY-MM-DD') AS date, name, created_by AS "createdBy", created_at AS "createdAt"
     FROM holidays WHERE workspace_id = $1 ORDER BY date ASC`,
    [workspaceId]
  );
}
async function addHoliday({ workspaceId, date, name, createdBy }) {
  const { rows } = await pool.query(
    `INSERT INTO holidays (workspace_id, date, name, created_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (workspace_id, date) DO UPDATE SET name = $3
     RETURNING id, workspace_id AS "workspaceId", to_char(date, 'YYYY-MM-DD') AS date, name, created_by AS "createdBy", created_at AS "createdAt"`,
    [workspaceId, date, name, createdBy]
  );
  return rows[0];
}
async function deleteHoliday(id) {
  await pool.query("DELETE FROM holidays WHERE id = $1", [id]);
}
async function getHolidayById(id) {
  return one(`SELECT id, workspace_id AS "workspaceId" FROM holidays WHERE id = $1`, [id]);
}

/* ==================== activity log (one entry per person per day, multiple table blocks each) ==================== */

async function getActivityLogsForUser(userId, workspaceId, { from, to } = {}) {
  const params = [userId, workspaceId];
  let where = "user_id = $1 AND workspace_id = $2";
  if (from) { params.push(from); where += ` AND entry_date >= $${params.length}`; }
  if (to) { params.push(to); where += ` AND entry_date <= $${params.length}`; }
  return many(
    `SELECT id, user_id AS "userId", workspace_id AS "workspaceId", to_char(entry_date, 'YYYY-MM-DD') AS "entryDate",
            content, created_at AS "createdAt", updated_at AS "updatedAt"
     FROM activity_logs WHERE ${where} ORDER BY entry_date DESC`,
    params
  );
}

async function getTeamActivityLogs(workspaceId, { from, to } = {}) {
  const params = [workspaceId];
  let where = "al.workspace_id = $1";
  if (from) { params.push(from); where += ` AND al.entry_date >= $${params.length}`; }
  if (to) { params.push(to); where += ` AND al.entry_date <= $${params.length}`; }
  return many(
    `SELECT al.id, al.user_id AS "userId", u.name AS "userName", u.color AS "userColor", u.initials AS "userInitials",
            to_char(al.entry_date, 'YYYY-MM-DD') AS "entryDate", al.content, al.updated_at AS "updatedAt",
            (SELECT count(*)::int FROM activity_log_comments c WHERE c.activity_log_id = al.id) AS "commentCount"
     FROM activity_logs al JOIN users u ON u.id = al.user_id
     WHERE ${where} ORDER BY al.entry_date DESC, u.name ASC`,
    params
  );
}

async function upsertActivityLog({ userId, workspaceId, entryDate, content }) {
  const { rows } = await pool.query(
    `INSERT INTO activity_logs (user_id, workspace_id, entry_date, content, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, now())
     ON CONFLICT (user_id, workspace_id, entry_date) DO UPDATE SET content = $4::jsonb, updated_at = now()
     RETURNING id, user_id AS "userId", workspace_id AS "workspaceId", to_char(entry_date, 'YYYY-MM-DD') AS "entryDate",
               content, created_at AS "createdAt", updated_at AS "updatedAt"`,
    [userId, workspaceId, entryDate, JSON.stringify(content)]
  );
  return rows[0];
}

async function getActivityLogWithContent(id) {
  return one(
    `SELECT id, user_id AS "userId", workspace_id AS "workspaceId",
            to_char(entry_date, 'YYYY-MM-DD') AS "entryDate", content
     FROM activity_logs WHERE id = $1`,
    [id]
  );
}

async function getActivityLogById(id) {
  return one(
    `SELECT id, user_id AS "userId", workspace_id AS "workspaceId", to_char(entry_date, 'YYYY-MM-DD') AS "entryDate"
     FROM activity_logs WHERE id = $1`,
    [id]
  );
}

async function getActivityLogByDate(userId, workspaceId, entryDate) {
  return one(
    `SELECT id, user_id AS "userId", workspace_id AS "workspaceId", to_char(entry_date, 'YYYY-MM-DD') AS "entryDate"
     FROM activity_logs WHERE user_id = $1 AND workspace_id = $2 AND entry_date = $3`,
    [userId, workspaceId, entryDate]
  );
}

const ACTIVITY_ATTACHMENT_SELECT = `
  SELECT a.id, a.activity_log_id AS "activityLogId", a.uploaded_by AS "uploadedBy", a.file_name AS "fileName",
         a.mime_type AS "mimeType", a.size_bytes AS "sizeBytes", a.created_at AS "createdAt",
         u.name AS "uploaderName"
  FROM activity_log_attachments a LEFT JOIN users u ON u.id = a.uploaded_by
`;

async function getAttachmentsForActivityLog(activityLogId) {
  return many(`${ACTIVITY_ATTACHMENT_SELECT} WHERE a.activity_log_id = $1 ORDER BY a.created_at ASC`, [activityLogId]);
}

async function getActivityLogAttachmentById(id) {
  return one(
    `SELECT id, activity_log_id AS "activityLogId", uploaded_by AS "uploadedBy", file_name AS "fileName",
            mime_type AS "mimeType", size_bytes AS "sizeBytes", storage_path AS "storagePath", created_at AS "createdAt"
     FROM activity_log_attachments WHERE id = $1`,
    [id]
  );
}

async function addActivityLogAttachment({ activityLogId, uploadedBy, fileName, mimeType, sizeBytes, storagePath }) {
  const { rows } = await pool.query(
    `INSERT INTO activity_log_attachments (activity_log_id, uploaded_by, file_name, mime_type, size_bytes, storage_path)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [activityLogId, uploadedBy, fileName, mimeType, sizeBytes, storagePath]
  );
  const list = await getAttachmentsForActivityLog(activityLogId);
  return list.find((a) => a.id === rows[0].id);
}

async function deleteActivityLogAttachment(id) {
  const a = await getActivityLogAttachmentById(id);
  if (!a) return null;
  await pool.query("DELETE FROM activity_log_attachments WHERE id = $1", [id]);
  return a;
}

/* ==================== activity log comments ==================== */

async function getCommentsForActivityLog(activityLogId) {
  return many(
    `SELECT c.id, c.activity_log_id AS "activityLogId", c.author_id AS "authorId",
            u.name AS "authorName", u.color AS "authorColor", u.initials AS "authorInitials",
            c.body, c.created_at AS "createdAt"
     FROM activity_log_comments c LEFT JOIN users u ON u.id = c.author_id
     WHERE c.activity_log_id = $1 ORDER BY c.created_at ASC`,
    [activityLogId]
  );
}

async function addActivityLogComment({ activityLogId, authorId, body }) {
  const { rows } = await pool.query(
    `INSERT INTO activity_log_comments (activity_log_id, author_id, body) VALUES ($1, $2, $3) RETURNING id`,
    [activityLogId, authorId, body]
  );
  const all = await getCommentsForActivityLog(activityLogId);
  return all.find((c) => c.id === rows[0].id);
}

async function getActivityLogCommentById(id) {
  return one(
    `SELECT id, activity_log_id AS "activityLogId", author_id AS "authorId", body FROM activity_log_comments WHERE id = $1`,
    [id]
  );
}

async function deleteActivityLogComment(id) {
  await pool.query("DELETE FROM activity_log_comments WHERE id = $1", [id]);
}

/* ==================== profile ==================== */

async function updateUserProfile(userId, { name }) {
  const { rows } = await pool.query(`UPDATE users SET name = $2 WHERE id = $1 RETURNING ${USER_COLUMNS}`, [userId, name]);
  return rows[0];
}

/* ==================== payments (Accounts) ==================== */
// Amounts leave this layer as plain numbers; who may see them is decided in
// routes/payments.routes.js, which strips them for PM/BA.

const PAYMENT_SELECT = `
  SELECT m.id, m.project_id AS "projectId", p.name AS "projectName", p.identifier AS "projectIdentifier",
         p.currency, m.title, m.deliverable, to_char(m.due_date, 'YYYY-MM-DD') AS "dueDate",
         m.amount::float8 AS amount, m.invoice_no AS "invoiceNo", to_char(m.invoiced_on, 'YYYY-MM-DD') AS "invoicedOn",
         m.position, COALESCE(r.received, 0)::float8 AS received, r."lastReceivedOn"
  FROM payment_milestones m
  JOIN projects p ON p.id = m.project_id
  LEFT JOIN (
    SELECT payment_milestone_id, sum(amount) AS received, to_char(max(received_on), 'YYYY-MM-DD') AS "lastReceivedOn"
    FROM payment_receipts GROUP BY payment_milestone_id
  ) r ON r.payment_milestone_id = m.id
`;

async function getPaymentMilestones(workspaceId, projectId) {
  const params = [workspaceId];
  let where = "p.workspace_id = $1";
  if (projectId) { params.push(projectId); where += " AND m.project_id = $2"; }
  return many(`${PAYMENT_SELECT} WHERE ${where} ORDER BY lower(p.name), m.position, m.due_date NULLS LAST`, params);
}

async function getPaymentMilestoneById(id) {
  return one(`${PAYMENT_SELECT} WHERE m.id = $1`, [id]);
}

async function createPaymentMilestone({ projectId, title, deliverable, dueDate, amount, invoiceNo, invoicedOn, createdBy }) {
  const row = await one(
    `INSERT INTO payment_milestones (project_id, title, deliverable, due_date, amount, invoice_no, invoiced_on, position, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT COALESCE(MAX(position), -1) + 1 FROM payment_milestones WHERE project_id = $1), $8)
     RETURNING id`,
    [projectId, title, deliverable || "", dueDate || null, amount, invoiceNo || "", invoicedOn || null, createdBy]
  );
  return getPaymentMilestoneById(row.id);
}

async function updatePaymentMilestone(id, patch) {
  const columnMap = { title: "title", deliverable: "deliverable", dueDate: "due_date", amount: "amount", invoiceNo: "invoice_no", invoicedOn: "invoiced_on" };
  const sets = [];
  const values = [];
  for (const [key, col] of Object.entries(columnMap)) {
    if (patch[key] === undefined) continue;
    values.push(["dueDate", "invoicedOn"].includes(key) ? (patch[key] || null) : patch[key]);
    sets.push(`${col} = $${values.length}`);
  }
  if (sets.length) {
    values.push(id);
    await pool.query(`UPDATE payment_milestones SET ${sets.join(", ")}, updated_at = now() WHERE id = $${values.length}`, values);
  }
  return getPaymentMilestoneById(id);
}

async function deletePaymentMilestone(id) {
  await pool.query("DELETE FROM payment_milestones WHERE id = $1", [id]);
}

async function getReceipts(milestoneId) {
  return many(
    `SELECT r.id, r.payment_milestone_id AS "milestoneId", r.amount::float8 AS amount,
            to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn", r.reference, r.created_at AS "createdAt",
            u.name AS "verifiedByName"
     FROM payment_receipts r LEFT JOIN users u ON u.id = r.verified_by
     WHERE r.payment_milestone_id = $1 ORDER BY r.received_on, r.created_at`,
    [milestoneId]
  );
}

async function addReceipt({ milestoneId, amount, receivedOn, reference, verifiedBy }) {
  return one(
    `INSERT INTO payment_receipts (payment_milestone_id, amount, received_on, reference, verified_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [milestoneId, amount, receivedOn, reference || "", verifiedBy]
  );
}

async function getReceiptById(id) {
  return one(`SELECT id, payment_milestone_id AS "milestoneId" FROM payment_receipts WHERE id = $1`, [id]);
}

async function deleteReceipt(id) {
  await pool.query("DELETE FROM payment_receipts WHERE id = $1", [id]);
}

async function getProjectContracts(workspaceId) {
  return many(
    `SELECT id, name, identifier, client_name AS "clientName", contract_ref AS "contractRef",
            contract_value::float8 AS "contractValue", currency
     FROM projects WHERE workspace_id = $1 ORDER BY lower(name)`,
    [workspaceId]
  );
}

async function setProjectContract(projectId, { contractValue, currency }) {
  const sets = [];
  const values = [];
  if (contractValue !== undefined) { values.push(contractValue); sets.push(`contract_value = $${values.length}`); }
  if (currency !== undefined) { values.push(currency); sets.push(`currency = $${values.length}`); }
  if (!sets.length) return;
  values.push(projectId);
  await pool.query(`UPDATE projects SET ${sets.join(", ")} WHERE id = $${values.length}`, values);
}

/* ==================== system health ==================== */

module.exports = {
  createSession, getSession, rotateSession, revokeSession, revokeUserSessions, listUserSessions, purgeOldSessions,
  listMeetings, getMeeting, createMeeting, updateMeeting, deleteMeeting,
  getUserById, getUserByEmail, createUser, updateUserPassword, ensurePlatformAdminFromEnv, updateUserAvatar, getUserAvatar, updateUserAppearance, updateUserProfile,
  createPasswordReset, getValidPasswordReset, consumePasswordReset,
  getWorkspacesForUser, getWorkspaceById, createWorkspace, renameWorkspace,
  getAllUsersWithMemberships, countSuperAdmins, setSuperAdmin, setWorkspaceMemberRole,
  getMembership, getWorkspaceMembers, countAdmins, addWorkspaceMember, setMemberRole, updateMemberTitle, removeMember,
  getWorkspaceWorkload,
  createInvite, getPendingInvitesForEmail, acceptInvite,
  getProjectsForWorkspace, getProjectById, createProject, getOrCreateGeneralProject, deleteProject, setProjectComplete, setProjectLead, updateProject, reorderProjects,
  getProjectMembers, addProjectMember, removeProjectMember,
  getMilestones, getMilestoneById, createMilestone, updateMilestone, deleteMilestoneById, reorderMilestone,
  getWorkspaceMilestones, moveMilestoneToProject,
  addMilestoneLink, deleteMilestoneLink,
  getAttachmentsForMilestone, getMilestoneAttachmentById, addMilestoneAttachment, deleteMilestoneAttachment,
  getTasks, getAllTasksForWorkspace, getTaskById, createTask, updateTask, deleteTask, moveChildrenToProject,
  rollUpParent, countOpenChildren, addStatusHistory, getStatusHistory, getProjectPlannerIds, setBoardOrder,
  getActiveRecurringHeads, getSeriesOccurrenceDates, createRecurrenceOccurrence,
  deleteUntouchedFutureOccurrences, promoteNextSeriesHead,
  addRecurrenceException, stopSeries,
  getAttachmentsForTask, getAttachmentById, addAttachment, deleteAttachment,
  getCommentsForTask, addComment,
  getLinksForTask, addLink, getLinkById, deleteLink,
  getLinksForProject, addProjectLink, getProjectLinkById, deleteProjectLink,
  getDocumentsForProject,
  getTaskFilesForProject,
  getTaskLinksForProject, getDocumentById, addDocument, deleteDocument,
  getHolidays, addHoliday, deleteHoliday, getHolidayById,
  getActivityLogsForUser, getTeamActivityLogs, upsertActivityLog, getActivityLogById, getActivityLogWithContent, getActivityLogByDate,
  getCommentsForActivityLog, addActivityLogComment, getActivityLogCommentById, deleteActivityLogComment,
  getAttachmentsForActivityLog, getActivityLogAttachmentById, addActivityLogAttachment, deleteActivityLogAttachment,
  getTasksDueInTwoDays, markDueReminderSent,
  getNotificationsForUser, createNotification, markNotificationRead, markAllRead,
  getPaymentMilestones, getPaymentMilestoneById, createPaymentMilestone, updatePaymentMilestone, deletePaymentMilestone,
  getReceipts, addReceipt, getReceiptById, deleteReceipt, getProjectContracts, setProjectContract,
};