const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const {
  getUserByEmail, getUserById, createUser, updateUserPassword,
  getAllUsersWithMemberships, countSuperAdmins, setSuperAdmin,
  getWorkspacesForUser, getWorkspaceById, getMembership, addWorkspaceMember, setWorkspaceMemberRole,
  revokeUserSessions,
} = require("../db");
const { authenticate } = require("../auth");
const { endSessions } = require("../socket");
const { requirePlatformAdmin } = require("../middleware/workspace");
const { broadcastMemberAdded } = require("../utils/notify");
const { formatName } = require("../utils/names");
const { publicUser } = require("../utils/publicUser");
const { pool } = require("../pool");
const { ROLES } = require("../utils/roles");
const { MULTI_WORKSPACE } = require("../utils/features");

const router = express.Router();
router.use(authenticate, requirePlatformAdmin);

const audit = (req, what) => console.log(`[super-admin] ${req.user.email}: ${what}`);

// Readable but strong: 4 groups of 4 from an alphabet without look-alikes
// (no 0/O, 1/l/I), e.g. "k7Qm-Xp3r-W9fd-2HtB". ~95 bits.
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function generatePassword() {
  const bytes = crypto.randomBytes(16);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

const envSuperAdmins = () =>
  (process.env.PLATFORM_ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

// Everything the Super Admin page shows, in one request.
router.get("/overview", async (req, res, next) => {
  try {
    const [workspaces, users] = await Promise.all([
      getWorkspacesForUser(req.user.id, { includeAll: true }),
      getAllUsersWithMemberships(),
    ]);
    const env = envSuperAdmins();
    res.json({
      workspaces,
      users: users.map((u) => ({ ...u, superAdminFromEnv: env.includes(String(u.email).toLowerCase()) })),
    });
  } catch (err) { next(err); }
});

router.get("/stats", async (req, res, next) => {
  try {
    const tz = process.env.REPORT_TZ || "Asia/Thimphu";
    const today = `(now() AT TIME ZONE '${tz.replace(/'/g, "")}')::date`;
    const [totals, perWorkspace, weekly, members] = await Promise.all([
      pool.query(`
        SELECT
          (SELECT count(*)::int FROM users) AS users,
          (SELECT count(*)::int FROM workspaces) AS workspaces,
          (SELECT count(*)::int FROM projects WHERE completed_at IS NULL) AS "activeProjects",
          (SELECT count(*)::int FROM projects WHERE completed_at IS NOT NULL) AS "completedProjects",
          (SELECT count(*)::int FROM tasks WHERE status <> 'done') AS "openTasks",
          (SELECT count(*)::int FROM tasks WHERE status <> 'done' AND due < ${today}) AS "overdueTasks",
          (SELECT count(*)::int FROM tasks WHERE status = 'done') AS "doneTasks",
          (SELECT count(*)::int FROM tasks WHERE status = 'done'
             AND (completed_at AT TIME ZONE '${tz}')::date >= date_trunc('month', ${today})::date) AS "doneThisMonth",
          (SELECT count(*)::int FROM tasks WHERE parent_id IS NOT NULL) AS "subTasks"`),
      pool.query(`
        SELECT w.id, w.name,
          (SELECT count(*)::int FROM workspace_members m WHERE m.workspace_id = w.id) AS members,
          (SELECT count(*)::int FROM projects p WHERE p.workspace_id = w.id AND p.completed_at IS NULL) AS projects,
          count(t.id) FILTER (WHERE t.status <> 'done' AND (t.due IS NULL OR t.due >= ${today}))::int AS open,
          count(t.id) FILTER (WHERE t.status <> 'done' AND t.due < ${today})::int AS overdue,
          count(t.id) FILTER (WHERE t.status = 'done')::int AS done
        FROM workspaces w LEFT JOIN tasks t ON t.workspace_id = w.id
        GROUP BY w.id ORDER BY w.name`),
      pool.query(`
        WITH weeks AS (
          SELECT generate_series(date_trunc('week', ${today}) - interval '11 weeks', date_trunc('week', ${today}), interval '1 week')::date AS wk
        )
        SELECT to_char(wk, 'YYYY-MM-DD') AS week,
          (SELECT count(*)::int FROM tasks t WHERE (t.created_at AT TIME ZONE '${tz}')::date >= wk AND (t.created_at AT TIME ZONE '${tz}')::date < wk + 7) AS created,
          (SELECT count(*)::int FROM tasks t WHERE t.status = 'done' AND (t.completed_at AT TIME ZONE '${tz}')::date >= wk AND (t.completed_at AT TIME ZONE '${tz}')::date < wk + 7) AS completed
        FROM weeks ORDER BY wk`),
      // Busiest people across the platform — who is carrying the most open work.
      pool.query(`
        SELECT u.id, u.name, u.color, u.initials,
          count(t.id) FILTER (WHERE t.status <> 'done')::int AS open,
          count(t.id) FILTER (WHERE t.status <> 'done' AND t.due < ${today})::int AS overdue
        FROM users u JOIN tasks t ON t.assignee_id = u.id OR t.assignee_2_id = u.id
        GROUP BY u.id HAVING count(t.id) FILTER (WHERE t.status <> 'done') > 0
        ORDER BY open DESC, overdue DESC LIMIT 10`),
    ]);
    res.json({ totals: totals.rows[0], workspaces: perWorkspace.rows, weekly: weekly.rows, busiest: members.rows });
  } catch (err) { next(err); }
});

router.post("/users", async (req, res, next) => {
  try {
    const { name, email, password, role, title, superAdmin } = req.body || {};
    let { workspaceId } = req.body || {};
    // One workspace: new accounts always go into it.
    if (!workspaceId && !MULTI_WORKSPACE) workspaceId = (await getWorkspacesForUser(req.user.id, { includeAll: true }))[0]?.id;
    const cleanName = formatName(name || "");
    if (!cleanName) return res.status(400).json({ error: "Name is required" });
    if (cleanName.length > 80) return res.status(400).json({ error: "Name is too long" });
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "A valid email is required" });
    if (password && String(password).length < 8) return res.status(400).json({ error: "A password you set here must be at least 8 characters" });
    if (role && !ROLES.includes(role)) return res.status(400).json({ error: `Role must be one of: ${ROLES.join(", ")}` });
    if (await getUserByEmail(email)) return res.status(409).json({ error: "An account with this email already exists" });
    if (workspaceId && !(await getWorkspaceById(workspaceId))) return res.status(400).json({ error: "That workspace doesn't exist" });

    const plain = password ? String(password) : generatePassword();
    const user = await createUser({ name: cleanName, email: String(email).toLowerCase(), passwordHash: bcrypt.hashSync(plain, 10), defaultTitle: title?.trim() || null });
    if (superAdmin) await setSuperAdmin(user.id, true);
    if (workspaceId) {
      await addWorkspaceMember({ workspaceId, userId: user.id, title: title?.trim() || null });
      if (role && role !== "member") await setWorkspaceMemberRole(workspaceId, user.id, role);
      broadcastMemberAdded(workspaceId);
    }
    audit(req, `created account ${user.email}${superAdmin ? " (Super Admin)" : ""}${workspaceId ? ` in workspace ${workspaceId} as ${role || "member"}` : ""}`);
    res.status(201).json({
      user: publicUser(await getUserById(user.id)),
      // Only present when WE made the password up; shown to the Super Admin
      // once and never stored in readable form.
      temporaryPassword: password ? undefined : plain,
    });
  } catch (err) { next(err); }
});

// Reset someone's password. Signs out all their existing sessions (see
// password_changed_at in auth.js). Returns the new password ONCE.
router.post("/users/:userId/reset-password", async (req, res, next) => {
  try {
    const user = await getUserById(req.params.userId);
    if (!user) return res.status(404).json({ error: "No such account" });
    if (user.id === req.user.id) return res.status(400).json({ error: "Change your own password from your profile instead" });
    const plain = generatePassword();
    await updateUserPassword(user.id, bcrypt.hashSync(plain, 10));
    endSessions(await revokeUserSessions(user.id, "password_reset"), "password");
    audit(req, `reset the password of ${user.email}`);
    res.json({ temporaryPassword: plain, email: user.email });
  } catch (err) { next(err); }
});

// Grant or remove Super Admin.
router.patch("/users/:userId/super-admin", async (req, res, next) => {
  try {
    const value = Boolean(req.body?.superAdmin);
    const user = await getUserById(req.params.userId);
    if (!user) return res.status(404).json({ error: "No such account" });
    if (!value) {
      if (user.isPlatformAdmin && (await countSuperAdmins()) <= 1) {
        return res.status(400).json({ error: "This is the only Super Admin. Make someone else Super Admin first." });
      }
      // The env allowlist re-grants it on every sign-in, so removing it here
      // would silently undo itself. Say so instead.
      if (envSuperAdmins().includes(user.email.toLowerCase())) {
        return res.status(400).json({ error: "This person is a Super Admin through PLATFORM_ADMIN_EMAILS on the server. Remove their email there first." });
      }
    }
    await setSuperAdmin(user.id, value);
    audit(req, `${value ? "granted" : "removed"} Super Admin ${value ? "to" : "from"} ${user.email}`);
    res.json({ ok: true, superAdmin: value });
  } catch (err) { next(err); }
});

// Add an existing account to a workspace, or change their role there.
router.put("/workspaces/:workspaceId/members/:userId", async (req, res, next) => {
  try {
    const { role } = req.body || {};
    if (!ROLES.includes(role)) return res.status(400).json({ error: `Role must be one of: ${ROLES.join(", ")}` });
    if (!(await getWorkspaceById(req.params.workspaceId))) return res.status(404).json({ error: "Workspace not found" });
    const user = await getUserById(req.params.userId);
    if (!user) return res.status(404).json({ error: "No such account" });
    const existing = await getMembership(req.params.workspaceId, user.id);
    if (!existing) await addWorkspaceMember({ workspaceId: req.params.workspaceId, userId: user.id, title: user.defaultTitle || null });
    if (!existing || existing.role !== role) await setWorkspaceMemberRole(req.params.workspaceId, user.id, role);
    broadcastMemberAdded(req.params.workspaceId);
    audit(req, `${existing ? "set" : "added"} ${user.email} ${existing ? "to" : "as"} ${role} in workspace ${req.params.workspaceId}`);
    res.json({ ok: true, added: !existing });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.generatePassword = generatePassword;
