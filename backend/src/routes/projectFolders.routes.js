const express = require("express");
const { pool } = require("../pool");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, requireRole } = require("../middleware/workspace");
const { broadcastProjectsChanged } = require("../utils/notify");

const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember);

const MAX_NAME = 80;
const cleanName = (v) => String(v || "").trim().replace(/\s+/g, " ").slice(0, MAX_NAME);

const folderInWorkspace = async (id, workspaceId) => {
  const { rows } = await pool.query("SELECT id, parent_id AS \"parentId\" FROM project_folders WHERE id = $1 AND workspace_id = $2", [id, workspaceId]);
  return rows[0] || null;
};

// Would putting `folderId` inside `newParentId` make a loop? Walk up from
// the new parent; if we meet the folder itself, it's a loop.
const wouldCycle = async (folderId, newParentId) => {
  let cursor = newParentId;
  for (let guard = 0; cursor && guard < 100; guard++) {
    if (cursor === folderId) return true;
    const { rows } = await pool.query("SELECT parent_id FROM project_folders WHERE id = $1", [cursor]);
    cursor = rows[0]?.parent_id || null;
  }
  return false;
};

router.get("/", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, parent_id AS "parentId", position, created_at AS "createdAt"
       FROM project_folders WHERE workspace_id = $1 ORDER BY position, lower(name)`,
      [req.params.workspaceId]
    );
    res.json({ folders: rows });
  } catch (err) { next(err); }
});

router.post("/", requireRole("admin", "pm"), async (req, res, next) => {
  try {
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: "Give the folder a name" });
    const parentId = req.body?.parentId || null;
    if (parentId && !(await folderInWorkspace(parentId, req.params.workspaceId))) {
      return res.status(400).json({ error: "That parent folder isn't in this workspace" });
    }
    const { rows } = await pool.query(
      `INSERT INTO project_folders (workspace_id, parent_id, name, position, created_by)
       VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position), -1) + 1 FROM project_folders WHERE workspace_id = $1), $4)
       RETURNING id, name, parent_id AS "parentId", position`,
      [req.params.workspaceId, parentId, name, req.user.id]
    );
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(201).json({ folder: rows[0] });
  } catch (err) { next(err); }
});

// Declared before "/:id" so "assign" is never read as a folder id.
router.put("/assign", requireRole("admin", "pm"), async (req, res, next) => {
  try {
    const { projectId } = req.body || {};
    const folderId = req.body?.folderId || null;
    const { rows: proj } = await pool.query("SELECT id FROM projects WHERE id::text = $1 AND workspace_id = $2", [String(projectId || ""), req.params.workspaceId]);
    if (!proj.length) return res.status(404).json({ error: "Project not found" });
    if (folderId && !(await folderInWorkspace(folderId, req.params.workspaceId))) {
      return res.status(400).json({ error: "That folder isn't in this workspace" });
    }
    await pool.query("UPDATE projects SET folder_id = $2 WHERE id = $1", [projectId, folderId]);
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.patch("/:id", requireRole("admin", "pm"), async (req, res, next) => {
  try {
    const folder = await folderInWorkspace(req.params.id, req.params.workspaceId);
    if (!folder) return res.status(404).json({ error: "Folder not found" });
    const sets = []; const vals = [];
    if (req.body?.name !== undefined) {
      const name = cleanName(req.body.name);
      if (!name) return res.status(400).json({ error: "Give the folder a name" });
      vals.push(name); sets.push(`name = $${vals.length}`);
    }
    if (req.body?.parentId !== undefined) {
      const parentId = req.body.parentId || null;
      if (parentId) {
        if (!(await folderInWorkspace(parentId, req.params.workspaceId))) return res.status(400).json({ error: "That folder isn't in this workspace" });
        if (await wouldCycle(folder.id, parentId)) return res.status(400).json({ error: "A folder can't go inside itself" });
      }
      vals.push(parentId); sets.push(`parent_id = $${vals.length}`);
    }
    if (!sets.length) return res.status(400).json({ error: "Nothing to change" });
    vals.push(folder.id);
    const { rows } = await pool.query(
      `UPDATE project_folders SET ${sets.join(", ")} WHERE id = $${vals.length} RETURNING id, name, parent_id AS "parentId", position`,
      vals
    );
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ folder: rows[0] });
  } catch (err) { next(err); }
});

// Deleting a folder never deletes a project: its projects and sub-folders
// move up to the folder's own parent, in one transaction.
router.delete("/:id", requireRole("admin", "pm"), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const folder = await folderInWorkspace(req.params.id, req.params.workspaceId);
    if (!folder) return res.status(404).json({ error: "Folder not found" });
    await client.query("BEGIN");
    await client.query("UPDATE projects SET folder_id = $2 WHERE folder_id = $1", [folder.id, folder.parentId]);
    await client.query("UPDATE project_folders SET parent_id = $2 WHERE parent_id = $1", [folder.id, folder.parentId]);
    await client.query("DELETE FROM project_folders WHERE id = $1", [folder.id]);
    await client.query("COMMIT");
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    next(err);
  } finally { client.release(); }
});

module.exports = router;
