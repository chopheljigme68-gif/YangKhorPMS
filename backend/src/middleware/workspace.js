const { getMembership, getProjectById, getWorkspaceById } = require("../db");
const { canPlanProject } = require("../utils/roles");

async function requireWorkspaceMember(req, res, next) {
  try {
    const workspaceId = req.params.workspaceId;
    let membership = await getMembership(workspaceId, req.user.id);
    if (!membership && req.user.isPlatformAdmin) {
      if (!(await getWorkspaceById(workspaceId))) return res.status(404).json({ error: "Workspace not found" });
      membership = { workspaceId, userId: req.user.id, role: "admin", superAdmin: true };
    }
    if (!membership) return res.status(403).json({ error: "You are not a member of this workspace" });
    // CEO/CTO accounts are read-only everywhere (BRD section 3).
    if (membership.role === "executive" && !["GET", "HEAD"].includes(req.method)) {
      return res.status(403).json({ error: "Executive accounts are read-only" });
    }
    req.membership = membership;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.membership) return res.status(500).json({ error: "requireRole used without requireWorkspaceMember" });
    if (!allowedRoles.includes(req.membership.role)) {
      return res.status(403).json({ error: "Your role doesn't allow this" });
    }
    next();
  };
}

// Keeps a role out of a whole router, e.g. executives out of operational
// work screens (tasks, logs, reports) — they get the portfolio dashboard.
function denyRole(...roles) {
  return (req, res, next) => {
    if (req.membership && roles.includes(req.membership.role)) {
      return res.status(403).json({ error: "Your role doesn't have access to this" });
    }
    next();
  };
}

async function requireProjectInWorkspace(req, res, next) {
  try {
    const project = await getProjectById(req.params.projectId);
    if (!project || project.workspaceId !== req.params.workspaceId) {
      return res.status(404).json({ error: "Project not found" });
    }
    req.project = project;
    next();
  } catch (err) {
    next(err);
  }
}

function requirePlatformAdmin(req, res, next) {
  if (!req.user.isPlatformAdmin) {
    return res.status(403).json({ error: "Only a Super Admin can do this. Ask whoever set up your system to grant you access." });
  }
  next();
}

function requireProjectManager(req, res, next) {
  if (!req.membership) return res.status(500).json({ error: "requireProjectManager used without requireWorkspaceMember" });
  if (!req.project) return res.status(500).json({ error: "requireProjectManager used without requireProjectInWorkspace" });
  if (!canPlanProject(req.membership, req.project, req.user.id)) {
    return res.status(403).json({ error: "Only an admin, or this project's PM or BA, can do this" });
  }
  next();
}

module.exports = { requireWorkspaceMember, requireRole, denyRole, requireProjectInWorkspace, requirePlatformAdmin, requireProjectManager };
