const express = require("express");
const fs = require("fs");
const {
  getProjectsForWorkspace, createProject, deleteProject, getProjectById, setProjectComplete, setProjectLead, updateProject, reorderProjects,
  getProjectMembers, addProjectMember, removeProjectMember, getMembership,
  getMilestones, getMilestoneById, createMilestone, updateMilestone, deleteMilestoneById, reorderMilestone,
  moveMilestoneToProject,
  addMilestoneLink, deleteMilestoneLink,
  getAttachmentsForMilestone, getMilestoneAttachmentById, addMilestoneAttachment, deleteMilestoneAttachment,
  getDocumentsForProject, getDocumentById, addDocument, deleteDocument,
  getTaskFilesForProject, getTaskLinksForProject,
  getLinksForProject, addProjectLink, getProjectLinkById, deleteProjectLink,
} = require("../db");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, requireRole, denyRole, requireProjectInWorkspace, requireProjectManager } = require("../middleware/workspace");
const { canPlanProject } = require("../utils/roles");
const { broadcastProjectsChanged, broadcastDocumentsChanged } = require("../utils/notify");
const { projectUpload, milestoneUpload } = require("../utils/upload");

const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember);

router.get("/", async (req, res, next) => {
  try {
    res.json({ projects: await getProjectsForWorkspace(req.params.workspaceId) });
  } catch (err) { next(err); }
});

const PROJECT_TYPES = ["new_development", "enhancement", "internal", "warranty", "amc"];
const PROJECT_STATUSES = ["active", "on_hold", "cancelled"];
const HEALTH = ["on_track", "at_risk", "off_track", "not_assessed"];

// Portfolio fields shared by create and edit. Returns an error string or null.
function portfolioError({ projectType, status, health, clientName, contractRef }) {
  if (projectType !== undefined && !PROJECT_TYPES.includes(projectType)) return "Unknown project type";
  if (status !== undefined && !PROJECT_STATUSES.includes(status)) return "Status must be active, on_hold or cancelled";
  if (health !== undefined && !HEALTH.includes(health)) return "Unknown health value";
  if (clientName !== undefined && String(clientName).length > 160) return "Keep the client name under 160 characters";
  if (contractRef !== undefined && String(contractRef).length > 160) return "Keep the contract reference under 160 characters";
  return null;
}

// PM owns project setup (BRD section 3); an admin can too.
router.post("/", requireRole("admin", "pm"), async (req, res, next) => {
  try {
    const { name, description, deadline, startDate, memberIds, clientName, projectType, contractRef, health } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ error: "Project name is required" });
    const invalid = portfolioError({ projectType, health, clientName, contractRef });
    if (invalid) return res.status(400).json({ error: invalid });
    const project = await createProject({
      workspaceId: req.params.workspaceId, name: name.trim(), description, deadline: deadline || null, startDate: startDate || null,
      createdBy: req.user.id, memberIds: Array.isArray(memberIds) ? memberIds : [],
      clientName: clientName ? String(clientName).trim() : "", projectType, contractRef: contractRef ? String(contractRef).trim() : "", health,
    });
    // The PM who sets a project up is its PM until an admin says otherwise.
    if (req.membership.role === "pm") await setProjectLead(project.id, req.user.id);
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(201).json({ project, members: await getProjectMembers(project.id) });
  } catch (err) { next(err); }
});

// Persist a manual drag-reorder of the sidebar project list. Manager-only,
// since it changes shared workspace structure everyone sees.
router.patch("/reorder", requireRole("admin", "pm"), async (req, res, next) => {
  try {
    const { orderedIds } = req.body || {};
    if (!Array.isArray(orderedIds) || orderedIds.some((id) => typeof id !== "string")) {
      return res.status(400).json({ error: "orderedIds must be an array of project ids" });
    }
    const projects = await reorderProjects(req.params.workspaceId, orderedIds);
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ projects });
  } catch (err) { next(err); }
});

router.delete("/:projectId", requireProjectInWorkspace, async (req, res, next) => {
  try {
    const { role } = req.membership;
    if (role !== "admin" && !(role === "pm" && canPlanProject(req.membership, req.project, req.user.id))) {
      return res.status(403).json({ error: "Only an admin, or this project's PM, can delete it" });
    }
    await deleteProject(req.params.projectId);
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(204).end();
  } catch (err) { next(err); }
});

router.patch("/:projectId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const { name, description, deadline, startDate, clientName, projectType, status, health, contractRef } = req.body || {};
    if (name !== undefined && !String(name).trim()) return res.status(400).json({ error: "Project name is required" });
    const invalid = portfolioError({ projectType, status, health, clientName, contractRef });
    if (invalid) return res.status(400).json({ error: invalid });
    if (name !== undefined && String(name).trim().length > 120) return res.status(400).json({ error: "Keep the project name under 120 characters" });

    const effectiveStart = startDate !== undefined ? startDate : req.project.startDate;
    const effectiveDeadline = deadline !== undefined ? deadline : req.project.deadline;
    if (effectiveDeadline && effectiveStart && new Date(effectiveStart) > new Date(effectiveDeadline)) {
      return res.status(400).json({ error: "Start date can't be after the deadline" });
    }

    const patch = {};
    if (name !== undefined) patch.name = String(name).trim();
    if (description !== undefined) patch.description = description;
    if (deadline !== undefined) patch.deadline = deadline;
    if (startDate !== undefined) patch.startDate = startDate;
    for (const [key, value] of Object.entries({ clientName, projectType, status, health, contractRef })) {
      if (value !== undefined) patch[key] = typeof value === "string" ? value.trim() : value;
    }
    const project = await updateProject(req.params.projectId, patch);
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ project });
  } catch (err) { next(err); }
});

router.patch("/:projectId/lead", requireProjectInWorkspace, requireRole("admin"), async (req, res, next) => {
  try {
    const { leadId } = req.body || {};
    if (leadId) {
      const membership = await getMembership(req.params.workspaceId, leadId);
      if (!membership) return res.status(400).json({ error: "That person isn't a member of this workspace" });
      if (membership.role === "executive") return res.status(400).json({ error: "An executive account can't be a project's PM" });
      await addProjectMember(req.params.projectId, leadId);
    }
    const project = await setProjectLead(req.params.projectId, leadId || null);
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ project });
  } catch (err) { next(err); }
});

router.patch("/:projectId/complete", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const { complete } = req.body || {};
    const project = await setProjectComplete(req.params.projectId, req.user.id, complete !== false);
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ project });
  } catch (err) { next(err); }
});

// ---------------- milestones (multiple per project, shown in sequence) ----------------
// Viewable by every workspace member; only admin/lead can create/edit/reorder.

router.get("/:projectId/milestones", requireProjectInWorkspace, async (req, res, next) => {
  try {
    res.json({ milestones: await getMilestones(req.params.projectId) });
  } catch (err) { next(err); }
});

const HTTP_URL = /^https?:\/\/\S+$/i;

router.post("/:projectId/milestones", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const { title, description, targetDate, link } = req.body || {};
    if (!title || !title.trim()) return res.status(400).json({ error: "Milestone title is required" });
    const linkUrl = link && typeof link.url === "string" ? link.url.trim() : "";
    if (linkUrl && !HTTP_URL.test(linkUrl)) return res.status(400).json({ error: "The link to the file must start with http:// or https://" });
    const milestone = await createMilestone({
      projectId: req.params.projectId, title: title.trim(), description, targetDate, createdBy: req.user.id,
    });
    if (linkUrl) {
      const label = (typeof link.label === "string" && link.label.trim()) || linkUrl;
      milestone.links = [await addMilestoneLink({ milestoneId: milestone.id, label, url: linkUrl, createdBy: req.user.id })];
    }
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(201).json({ milestone });
  } catch (err) { next(err); }
});

async function assertMilestoneInProject(milestoneId, projectId) {
  const m = await getMilestoneById(milestoneId);
  if (!m || m.projectId !== projectId) return null;
  return m;
}

router.put("/:projectId/milestones/:milestoneId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    const { title, description, targetDate, projectId: targetProjectId } = req.body || {};
    if (!title || !title.trim()) return res.status(400).json({ error: "Milestone title is required" });

    if (targetProjectId && targetProjectId !== req.params.projectId) {
      const target = await getProjectById(targetProjectId);
      if (!target || target.workspaceId !== req.params.workspaceId) return res.status(400).json({ error: "That project isn't in this workspace" });
      if (!canPlanProject(req.membership, target, req.user.id)) {
        return res.status(403).json({ error: "You can only move a milestone to a project you manage" });
      }
      await moveMilestoneToProject(req.params.milestoneId, targetProjectId);
    }

    const milestone = await updateMilestone(req.params.milestoneId, { title: title.trim(), description, targetDate });
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ milestone });
  } catch (err) { next(err); }
});

router.delete("/:projectId/milestones/:milestoneId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    await deleteMilestoneById(req.params.milestoneId);
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(204).end();
  } catch (err) { next(err); }
});

router.post("/:projectId/milestones/:milestoneId/move", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    const { direction } = req.body || {};
    if (direction !== "up" && direction !== "down") return res.status(400).json({ error: "direction must be up or down" });
    const milestones = await reorderMilestone(req.params.milestoneId, direction);
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ milestones });
  } catch (err) { next(err); }
});

router.post("/:projectId/milestones/:milestoneId/links", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    const { label, url } = req.body || {};
    if (!url || !/^https?:\/\//i.test(url.trim())) return res.status(400).json({ error: "A valid http(s) link is required" });
    const link = await addMilestoneLink({ milestoneId: req.params.milestoneId, label: (label || url).trim(), url: url.trim(), createdBy: req.user.id });
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(201).json({ link });
  } catch (err) { next(err); }
});

router.delete("/:projectId/milestones/:milestoneId/links/:linkId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    await deleteMilestoneLink(req.params.linkId);
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(204).end();
  } catch (err) { next(err); }
});

// ---------------- milestone files (view open to all, upload/remove admin/lead) ----------------

router.get("/:projectId/milestones/:milestoneId/attachments", requireProjectInWorkspace, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    res.json({ attachments: await getAttachmentsForMilestone(req.params.milestoneId) });
  } catch (err) { next(err); }
});

router.post("/:projectId/milestones/:milestoneId/attachments", requireProjectInWorkspace, requireProjectManager, (req, res, next) => {
  milestoneUpload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(404).json({ error: "Milestone not found" });
    }
    if (!req.file) return res.status(400).json({ error: "No file was uploaded" });
    const attachment = await addMilestoneAttachment({
      milestoneId: req.params.milestoneId, uploadedBy: req.user.id,
      fileName: req.file.originalname, mimeType: req.file.mimetype, sizeBytes: req.file.size, storagePath: req.file.path,
    });
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(201).json({ attachment });
  } catch (err) { next(err); }
});

router.get("/:projectId/milestones/:milestoneId/attachments/:attachmentId/file", requireProjectInWorkspace, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    const attachment = await getMilestoneAttachmentById(req.params.attachmentId);
    if (!attachment || attachment.milestoneId !== req.params.milestoneId) return res.status(404).json({ error: "Attachment not found" });
    if (!fs.existsSync(attachment.storagePath)) return res.status(404).json({ error: "File is missing from storage" });
    res.setHeader("Content-Type", attachment.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(attachment.fileName)}"`);
    fs.createReadStream(attachment.storagePath).pipe(res);
  } catch (err) { next(err); }
});

router.delete("/:projectId/milestones/:milestoneId/attachments/:attachmentId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const existing = await assertMilestoneInProject(req.params.milestoneId, req.params.projectId);
    if (!existing) return res.status(404).json({ error: "Milestone not found" });
    const attachment = await deleteMilestoneAttachment(req.params.attachmentId);
    if (attachment && attachment.milestoneId === req.params.milestoneId && fs.existsSync(attachment.storagePath)) {
      fs.unlink(attachment.storagePath, () => {});
    }
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(204).end();
  } catch (err) { next(err); }
});

// ---------------- project-level reference links ----------------

router.get("/:projectId/links", requireProjectInWorkspace, async (req, res, next) => {
  try {
    res.json({ links: await getLinksForProject(req.params.projectId) });
  } catch (err) { next(err); }
});

router.post("/:projectId/links", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const { label, url } = req.body || {};
    if (!url || !/^https?:\/\//i.test(url.trim())) return res.status(400).json({ error: "A valid http(s) link is required" });
    const link = await addProjectLink({ projectId: req.params.projectId, label: (label || url).trim(), url: url.trim(), createdBy: req.user.id });
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(201).json({ link });
  } catch (err) { next(err); }
});

router.delete("/:projectId/links/:linkId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const link = await getProjectLinkById(req.params.linkId);
    if (!link || link.projectId !== req.params.projectId) return res.status(404).json({ error: "Link not found" });
    await deleteProjectLink(req.params.linkId);
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(204).end();
  } catch (err) { next(err); }
});

router.get("/:projectId/documents", denyRole("executive"), requireProjectInWorkspace, async (req, res, next) => {
  try {
    const documents = await getDocumentsForProject(req.params.projectId);
    const [taskFiles, taskLinks] = await Promise.all([
      getTaskFilesForProject(req.params.projectId),
      getTaskLinksForProject(req.params.projectId),
    ]);
    const withPresence = (d) => ({ ...d, missing: !d.storagePath || !fs.existsSync(d.storagePath) });
    res.json({
      documents: documents.map(withPresence),
      taskFiles: taskFiles.map(withPresence),
      taskLinks,
    });
  } catch (err) { next(err); }
});

router.post("/:projectId/documents", requireProjectInWorkspace, requireProjectManager, (req, res, next) => {
  projectUpload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file was uploaded" });
    const document = await addDocument({
      projectId: req.params.projectId,
      uploadedBy: req.user.id,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      storagePath: req.file.path,
    });
    broadcastProjectsChanged(req.params.workspaceId);
    broadcastDocumentsChanged(req.params.workspaceId, req.params.projectId);
    res.status(201).json({ document });
  } catch (err) { next(err); }
});

router.get("/:projectId/documents/:documentId/file", denyRole("executive"), requireProjectInWorkspace, async (req, res, next) => {
  try {
    const doc = await getDocumentById(req.params.documentId);
    if (!doc || doc.projectId !== req.params.projectId) return res.status(404).json({ error: "Document not found" });
    if (!fs.existsSync(doc.storagePath)) return res.status(404).json({ error: "File is missing from storage" });

    res.setHeader("Content-Type", doc.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(doc.fileName)}"`);
    fs.createReadStream(doc.storagePath).pipe(res);
  } catch (err) { next(err); }
});

router.delete("/:projectId/documents/:documentId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const doc = await deleteDocument(req.params.documentId);
    if (doc && doc.projectId === req.params.projectId && fs.existsSync(doc.storagePath)) {
      fs.unlink(doc.storagePath, () => {});
    }
    broadcastProjectsChanged(req.params.workspaceId);
    broadcastDocumentsChanged(req.params.workspaceId, req.params.projectId);
    res.status(204).end();
  } catch (err) { next(err); }
});

// ---------------- project team (who's on this project — separate from task assignment) ----------------

router.get("/:projectId/members", requireProjectInWorkspace, async (req, res, next) => {
  try {
    res.json({ members: await getProjectMembers(req.params.projectId) });
  } catch (err) { next(err); }
});

router.post("/:projectId/members", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const { userId } = req.body || {};
    if (!userId) return res.status(400).json({ error: "userId is required" });
    const membership = await getMembership(req.params.workspaceId, userId);
    if (!membership) return res.status(400).json({ error: "That person isn't a member of this workspace" });
    if (membership.role === "executive") return res.status(400).json({ error: "Executive accounts aren't put on project teams" });
    const members = await addProjectMember(req.params.projectId, userId);
    broadcastProjectsChanged(req.params.workspaceId);
    res.status(201).json({ members });
  } catch (err) { next(err); }
});

router.delete("/:projectId/members/:userId", requireProjectInWorkspace, requireProjectManager, async (req, res, next) => {
  try {
    const members = await removeProjectMember(req.params.projectId, req.params.userId);
    broadcastProjectsChanged(req.params.workspaceId);
    res.json({ members });
  } catch (err) { next(err); }
});

module.exports = router;