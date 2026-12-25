// Word reports for people and projects.
import { useState } from "react";
import { Download, FileText, FolderKanban } from "lucide-react";
import { api } from "../../api.js";
import { canPlanProject } from "../../roles.js";
import { DateField } from "../../components/DateField.jsx";

/* ------------------------------------------------------------------ */
/* Work report — the whole team's record, or one person's, as a Word    */
/* document on Yangkhor letterhead.                                         */
/* ------------------------------------------------------------------ */
export const ReportPanel = ({ workspaceId, users, projects, currentUser, canManage }) => {
  const [who, setWho] = useState(canManage ? "all" : currentUser.id);
  const [scopeProject, setScopeProject] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const download = async () => {
    setBusy(true); setError(""); setDone("");
    try {
      const { blob, fileName } = await api.downloadTeamReport(workspaceId, {
        userId: who === "all" ? undefined : who,
        projectId: scopeProject === "all" ? undefined : scopeProject,
        from: from || undefined,
        to: to || undefined,
      });
      setDone(saveReportBlob({ blob, fileName }));
    } catch (err) {
      setError(err.message || "Couldn't build the report.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tfh-card" style={{ padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <FileText size={15} color="var(--accent)" />
        <span style={{ fontSize: 13.5, fontWeight: 700 }}>Work report (Word)</span>
      </div>
      <div style={{ fontSize: 12, color: "var(--text-faint)", marginBottom: 14, lineHeight: 1.5 }}>
        A full record on Yangkhor letterhead, project by project: every activity with its dates, times,
        status, description, meeting notes, comments, files and links — plus each person's
        logged activities. Leave the dates empty for everything on record.
      </div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ minWidth: 190 }}>
          <label className="tfh-label" htmlFor="tfh-report-who">Who</label>
          <select id="tfh-report-who" className="tfh-input" style={{ fontSize: 12.5 }} value={who} onChange={(e) => setWho(e.target.value)} disabled={!canManage}>
            {canManage && <option value="all">All team members</option>}
            {(canManage ? users : users.filter((u) => u.id === currentUser.id)).map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
        </div>
        <div style={{ minWidth: 190 }}>
          <label className="tfh-label" htmlFor="tfh-report-project">Project</label>
          <select id="tfh-report-project" className="tfh-input" style={{ fontSize: 12.5 }} value={scopeProject} onChange={(e) => setScopeProject(e.target.value)}>
            <option value="all">All projects</option>
            {(projects || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div style={{ minWidth: 150 }}>
          <label className="tfh-label">From (optional)</label>
          <DateField value={from} onChange={setFrom} />
        </div>
        <div style={{ minWidth: 150 }}>
          <label className="tfh-label">To (optional)</label>
          <DateField value={to} onChange={setTo} />
        </div>
        <button className="tfh-btn tfh-btn-accent" onClick={download} disabled={busy} style={{ flexShrink: 0 }}>
          <Download size={14} /> {busy ? "Building…" : "Download report"}
        </button>
      </div>
      {error && <div style={{ fontSize: 12, color: "var(--pri-high)", marginTop: 10 }}>{error}</div>}
      {done && <div style={{ fontSize: 12, color: "var(--stage-done)", marginTop: 10 }}>Saved {done}</div>}
    </div>
  );
};

// Saves a report the server built. Shared by the team and project reports.
export const saveReportBlob = ({ blob, fileName }) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return fileName;
};

export const ProjectReportPanel = ({ workspaceId, projects, currentUser, canManage, initialProjectId }) => {
  const reportable = (projects || []).filter((p) => canPlanProject(currentUser, p));
  const sorted = [
    ...reportable.filter((p) => !p.completedAt).sort((a, b) => a.name.localeCompare(b.name)),
    ...reportable.filter((p) => p.completedAt).sort((a, b) => a.name.localeCompare(b.name)),
  ];
  const [projectId, setProjectId] = useState(() => (sorted.some((p) => p.id === initialProjectId) ? initialProjectId : ""));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  if (!sorted.length) return null;

  const download = async () => {
    if (!projectId) { setError("Choose the project first."); return; }
    if (from && to && from > to) { setError("The From date must be on or before the To date."); return; }
    setBusy(true); setError(""); setDone("");
    try {
      setDone(saveReportBlob(await api.downloadProjectReport(workspaceId, { projectId, from: from || undefined, to: to || undefined })));
    } catch (err) {
      setError(err.message || "Couldn't build the project report.");
    } finally {
      setBusy(false);
    }
  };

  const active = sorted.filter((p) => !p.completedAt);
  const finished = sorted.filter((p) => p.completedAt);

  return (
    <div className="tfh-card" style={{ padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <FolderKanban size={15} color="var(--accent)" />
        <span style={{ fontSize: 13.5, fontWeight: 700 }}>Project report (Word)</span>
      </div>
      <div style={{ fontSize: 12, color: "var(--text-faint)", marginBottom: 14, lineHeight: 1.5 }}>
        Everything that happened on one project, in date order: a timeline, then every activity in full —
        who did it, when, status, how late, notes, comments, files and links — plus milestones and
        day-book entries tagged to the project. Leave the dates empty for the whole history.
      </div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ minWidth: 240, flex: "1 1 240px", maxWidth: 360 }}>
          <label className="tfh-label" htmlFor="tfh-project-report-project">Project</label>
          <select
            id="tfh-project-report-project" className="tfh-input" style={{ fontSize: 12.5 }}
            value={projectId} onChange={(e) => { setProjectId(e.target.value); setError(""); }}
          >
            <option value="" disabled>Choose a project…</option>
            {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {finished.length > 0 && (
              <optgroup label="Completed Projects">
                {finished.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
            )}
          </select>
        </div>
        <div style={{ minWidth: 150 }}>
          <label className="tfh-label">From (optional)</label>
          <DateField value={from} onChange={setFrom} ariaLabel="Project report from" />
        </div>
        <div style={{ minWidth: 150 }}>
          <label className="tfh-label">To (optional)</label>
          <DateField value={to} onChange={setTo} ariaLabel="Project report to" />
        </div>
        <button className="tfh-btn tfh-btn-accent" onClick={download} disabled={busy} style={{ flexShrink: 0 }}>
          <Download size={14} /> {busy ? "Building…" : "Download project report"}
        </button>
      </div>
      {error && <div role="alert" style={{ fontSize: 12, color: "var(--pri-high)", marginTop: 10 }}>{error}</div>}
      {done && <div style={{ fontSize: 12, color: "var(--stage-done)", marginTop: 10 }}>Saved {done}</div>}
    </div>
  );
};
