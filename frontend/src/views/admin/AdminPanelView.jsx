// Workspace settings and the admin panel.
import { useEffect, useState } from "react";
import { Building2, Check, Shield, Users } from "lucide-react";
import { api } from "../../api.js";
import { TeamView } from "../team/TeamView.jsx";
import { SystemHealthView } from "../SystemHealthView.jsx";

const WorkspaceSettings = ({ workspaceId, currentName, onRenamed }) => {
  const [name, setName] = useState(currentName || "");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  // Keep the field in step if the workspace is renamed elsewhere (another
  // admin, another tab) rather than stranding a stale value in the input.
  useEffect(() => { setName(currentName || ""); }, [currentName]);

  const dirty = name.trim() && name.trim() !== currentName;

  const submit = async (e) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await api.renameWorkspace(workspaceId, name.trim());
      await onRenamed();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err.message || "Couldn't rename the workspace.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tfh-card" style={{ padding: 20, maxWidth: 520 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Building2 size={15} color="var(--accent)" />
        <span style={{ fontSize: 13.5, fontWeight: 700 }}>Workspace name</span>
      </div>
      <div style={{ fontSize: 12.5, color: "var(--text-dim)", marginBottom: 14, lineHeight: 1.5 }}>
        This is what appears at the top of the sidebar and on every screen. Changing it
        updates it for everyone in the workspace immediately.
      </div>
      <form onSubmit={submit} style={{ display: "flex", gap: 8 }}>
        <input
          className="tfh-input" value={name} onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Yangkhor" maxLength={80} aria-label="Workspace name"
        />
        <button className="tfh-btn tfh-btn-accent" disabled={busy || !dirty} style={{ flexShrink: 0 }}>
          {busy ? "Saving…" : "Save"}
        </button>
      </form>
      {saved && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--accent)", marginTop: 10 }}>
          <Check size={13} /> Renamed — the sidebar is updated.
        </div>
      )}
      {error && <div style={{ fontSize: 12.5, color: "var(--pri-high)", marginTop: 10 }}>{error}</div>}
    </div>
  );
};

export const AdminPanelView = (props) => {
  const [tab, setTab] = useState("health");

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <Shield size={20} color="var(--accent)" />
          <span className="tfh-display" style={{ fontSize: 26, fontWeight: 600 }}>Admin Panel</span>
        </div>
        <div style={{ fontSize: 13.5, color: "var(--text-dim)" }}>System performance, users and roles, and workspace settings — visible only to the admin.</div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button className={`tfh-btn ${tab === "health" ? "tfh-btn-accent" : ""}`} onClick={() => setTab("health")}><Shield size={13} /> System Performance</button>
        <button className={`tfh-btn ${tab === "team" ? "tfh-btn-accent" : ""}`} onClick={() => setTab("team")}><Users size={13} /> Team Management</button>
        <button className={`tfh-btn ${tab === "workspace" ? "tfh-btn-accent" : ""}`} onClick={() => setTab("workspace")}><Building2 size={13} /> Workspace</button>
      </div>

      {tab === "health" ? (
        <SystemHealthView />
      ) : tab === "workspace" ? (
        <WorkspaceSettings
          workspaceId={props.workspaceId}
          currentName={props.workspaceName}
          onRenamed={props.onWorkspaceRenamed}
        />
      ) : (
        <TeamView
          tasks={props.tasks} users={props.users} currentUser={props.currentUser} onOpen={props.onOpen}
          onSetRole={props.onSetRole} onSetTitle={props.onSetTitle} onRemoveMember={props.onRemoveMember}
          onInvite={props.onInvite} canManage={props.canManage} workspaceId={props.workspaceId}
          projects={props.projects} onSetProjectLead={props.onSetProjectLead}
        />
      )}
    </div>
  );
};
