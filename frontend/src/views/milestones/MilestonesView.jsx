// Milestones.
import { useCallback, useEffect, useState } from "react";
import { Flag, FolderKanban, Lock } from "lucide-react";
import { api } from "../../api.js";
import { canPlanProject } from "../../roles.js";
import { getSocket } from "../../socket.js";
import { localDateStr } from "../../lib/dates.js";
import { Spinner } from "../../components/common.jsx";
import { MilestoneForm, MilestoneRow } from "./parts.jsx";

export const MilestonesView = ({ workspaceId, projects, currentProjectId, viewer }) => {
  const [milestones, setMilestones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState("all");

  // Same rule the server applies (requireProjectManager): workspace admin or
  // lead, or that project's own lead.
  const canManageProject = useCallback(
    (projectId) => canPlanProject(viewer, projects.find((p) => p.id === projectId)),
    [viewer, projects]
  );
  const formProjects = projects.filter((p) => canManageProject(p.id));
  const canAddAny = formProjects.some((p) => !p.completedAt);
  const defaultProject = currentProjectId && formProjects.some((p) => p.id === currentProjectId && !p.completedAt) ? currentProjectId : "";

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const { milestones: rows } = await api.getWorkspaceMilestones(workspaceId);
      setMilestones(rows);
      setLoadError("");
    } catch (err) {
      setLoadError(err.message || "Couldn't load milestones.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => { load(); }, [load]);

  // Milestones are shared: someone else adding one should show up here
  // without a reload. Every milestone change already broadcasts this.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const onChanged = () => load(true);
    socket.on("projects:changed", onChanged);
    return () => socket.off("projects:changed", onChanged);
  }, [load]);

  const projectName = (id) => projects.find((p) => p.id === id)?.name || "";

  const create = async ({ projectId, title, description, targetDate, link }) => {
    const { milestone } = await api.createMilestone(workspaceId, projectId, { title, description, targetDate, link });
    setMilestones((prev) => [...prev, { ...milestone, projectName: projectName(projectId), links: milestone.links || [], attachments: [] }]);
    load(true);
  };

  const save = async (m, { projectId, title, description, targetDate, link }) => {
    const { milestone } = await api.updateMilestone(workspaceId, m.projectId, m.id, { title, description, targetDate, projectId });
    let links = m.links || [];
    if (link) {
      // Created under the milestone's NEW project — it may just have moved.
      const { link: added } = await api.addMilestoneLink(workspaceId, projectId, m.id, link.label || link.url, link.url);
      links = [...links, added];
    }
    setMilestones((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...milestone, projectId, projectName: projectName(projectId), links } : x)));
  };

  const remove = async (m) => {
    await api.deleteMilestone(workspaceId, m.projectId, m.id);
    setMilestones((prev) => prev.filter((x) => x.id !== m.id));
  };

  const removeLink = async (m, linkId) => {
    await api.deleteMilestoneLink(workspaceId, m.projectId, m.id, linkId);
    setMilestones((prev) => prev.map((x) => (x.id === m.id ? { ...x, links: x.links.filter((l) => l.id !== linkId) } : x)));
  };

  const setAttachments = (m, attachments) => {
    setMilestones((prev) => prev.map((x) => (x.id === m.id ? { ...x, attachments } : x)));
  };

  // Upcoming first, soonest at the top — that's what you plan against. Then
  // what's already happened, most recent first, then anything undated.
  const today = localDateStr();
  const shown = milestones.filter((m) => filter === "all" || m.projectId === filter);
  const upcoming = shown.filter((m) => m.targetDate && m.targetDate >= today).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const past = shown.filter((m) => m.targetDate && m.targetDate < today).sort((a, b) => b.targetDate.localeCompare(a.targetDate));
  const undated = shown.filter((m) => !m.targetDate);
  const projectsWithMilestones = projects.filter((p) => milestones.some((m) => m.projectId === p.id));

  const group = (title, rows, hint) => rows.length > 0 && (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0 2px" }}>
        <span style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--text-faint)" }}>{title}</span>
        <span className="tfh-mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>{rows.length}</span>
        {hint && <span style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{hint}</span>}
      </div>
      <div className="tfh-card" style={{ padding: 0, overflow: "hidden" }}>
        {rows.map((m) => (
          <MilestoneRow
            key={m.id} milestone={m} projects={formProjects.length ? formProjects : projects}
            canManage={canManageProject(m.projectId)} workspaceId={workspaceId}
            onSave={save} onDelete={remove} onRemoveLink={removeLink} onAttachmentsChange={setAttachments}
          />
        ))}
      </div>
    </div>
  );

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <div className="tfh-display" style={{ fontSize: 26, fontWeight: 600, marginBottom: 4 }}>Milestones</div>
        <div style={{ fontSize: 13.5, color: "var(--text-dim)" }}>Key dates for every project, in one list.</div>
      </div>

      {canAddAny ? (
        <div className="tfh-card" style={{ padding: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Flag size={15} color="var(--accent)" />
            <span style={{ fontSize: 14, fontWeight: 700 }}>Add a milestone</span>
          </div>
          <MilestoneForm
            initial={{ projectId: defaultProject }}
            projects={formProjects}
            submitLabel="Add milestone" busyLabel="Adding…"
            onSubmit={create}
          />
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-dim)", background: "var(--raised)", padding: "9px 12px", borderRadius: 10 }}>
          <Lock size={13} /> View only — your admin, team lead, or a project's own lead adds milestones.
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>All milestones</span>
        {projectsWithMilestones.length > 1 && (
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginLeft: "auto" }}>
            <FolderKanban size={13} color="var(--text-faint)" />
            <select
              className="tfh-input" value={filter} onChange={(e) => setFilter(e.target.value)}
              style={{ fontSize: 12.5, minWidth: 200, paddingTop: 6, paddingBottom: 6 }} aria-label="Show milestones for project"
            >
              <option value="all">All projects ({milestones.length})</option>
              {projectsWithMilestones.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({milestones.filter((m) => m.projectId === p.id).length})</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 30, justifyContent: "center" }}><Spinner /> <span style={{ fontSize: 13, color: "var(--text-dim)" }}>Loading…</span></div>
      ) : loadError ? (
        <div style={{ fontSize: 12.5, color: "var(--pri-high)" }}>{loadError} <button className="tfh-btn tfh-btn-ghost" style={{ fontSize: 12 }} onClick={() => load()}>Try again</button></div>
      ) : shown.length === 0 ? (
        <div className="tfh-card" style={{ padding: 30, textAlign: "center" }}>
          <Flag size={22} color="var(--text-faint)" style={{ marginBottom: 8 }} />
          <div style={{ fontSize: 13, color: "var(--text-dim)" }}>
            No milestones yet{canAddAny ? " — add the first one with the form above." : "."}
          </div>
        </div>
      ) : (
        <>
          {group("Upcoming", upcoming, "soonest first")}
          {group("Past", past, "most recent first")}
          {group("No date", undated)}
        </>
      )}
    </div>
  );
};
