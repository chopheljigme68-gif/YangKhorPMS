// Project files.
import { useEffect, useRef, useState } from "react";
import { FileText, FolderKanban, FolderOpen, Link2, Lock, Paperclip, Upload } from "lucide-react";
import { api } from "../api.js";
import { canPlanProject } from "../roles.js";
import { getSocket } from "../socket.js";
import { FILE_UPLOADS_ENABLED } from "../lib/constants.js";
import { Spinner } from "../components/common.jsx";
import { LinksList } from "../components/LinksList.jsx";
import { DocumentRow } from "../components/ProjectFiles.jsx";

export const DocumentsView = ({ workspaceId, projectId, projects, projectName, viewer }) => {
  const [selectedId, setSelectedId] = useState(projectId || "");
  // Follow the sidebar when it changes — switching project there and then
  // opening Files should show that project, not whatever was last picked.
  useEffect(() => { if (projectId) setSelectedId(projectId); }, [projectId]);

  const selectedProject = projects?.find((p) => p.id === selectedId);
  const canManage = canPlanProject(viewer, selectedProject);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);
  const [links, setLinks] = useState([]);
  const [taskFiles, setTaskFiles] = useState([]);
  const [taskLinks, setTaskLinks] = useState([]);

  // `quiet` skips the loading state: a socket-driven refresh shouldn't blank
  // the page someone is reading.
  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [docs, { links: rows }] = await Promise.all([
        api.getDocuments(workspaceId, selectedId),
        api.getProjectLinks(workspaceId, selectedId),
      ]);
      setItems(docs.documents);
      setTaskFiles(docs.taskFiles || []);
      setTaskLinks(docs.taskLinks || []);
      setLinks(rows);
    } catch (err) {
      setError(err.message);
    } finally {
      if (!quiet) setLoading(false);
    }
  };

  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const canUpload = canManage && FILE_UPLOADS_ENABLED;
  const onDragEnter = (e) => {
    if (!canUpload || !e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDragOver = (e) => {
    if (!canUpload || !e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault(); // without this the browser just opens the file
    e.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (e) => {
    if (!canUpload) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = e.dataTransfer?.files;
    if (files?.length) handleFiles(files);
  };

  const addLink = async (label, url) => {
    const { link } = await api.addProjectLink(workspaceId, selectedId, label, url);
    setLinks((prev) => [...prev, link]);
  };
  const removeLink = async (linkId) => {
    await api.deleteProjectLink(workspaceId, selectedId, linkId);
    setLinks((prev) => prev.filter((l) => l.id !== linkId));
  };

  useEffect(() => { if (selectedId) load(); }, [workspaceId, selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const socket = getSocket();
    if (!socket || !selectedId) return undefined;
    const onDocumentsChanged = (payload) => {
      if (payload?.projectId && payload.projectId !== selectedId) return;
      load(true);
    };
    socket.on("documents:changed", onDocumentsChanged);
    return () => socket.off("documents:changed", onDocumentsChanged);
  }, [workspaceId, selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setUploading(true);
    setError("");
    try {
      for (const file of files) await api.uploadDocument(workspaceId, selectedId, file);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const remove = async (id) => {
    try {
      await api.deleteDocument(workspaceId, selectedId, id);
      setItems((prev) => prev.filter((d) => d.id !== id));
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div
      className="tfh-fade-in"
      style={{ display: "flex", flexDirection: "column", gap: 20, position: "relative", minHeight: 420 }}
      onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
    >
      {dragging && (
        <div className="tfh-dropzone" aria-hidden="true">
          <Upload size={26} color="var(--accent)" />
          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 10 }}>Drop files to upload</div>
          <div style={{ fontSize: 12.5, color: "var(--text-dim)", marginTop: 4 }}>
            They'll be added to {selectedProject?.name || "this project"}
          </div>
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div className="tfh-display" style={{ fontSize: 26, fontWeight: 600, marginBottom: 4 }}>Files</div>
          <div style={{ fontSize: 13.5, color: "var(--text-dim)" }}>Google Drive links and reference material, kept per project — visible to everyone here, not tied to a single task.</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <FolderKanban size={14} color="var(--text-faint)" />
            <select
              className="tfh-input"
              style={{ fontSize: 12.5, minWidth: 210, paddingTop: 7, paddingBottom: 7 }}
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              aria-label="Show files for project"
            >
              {(projects || []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.completedAt ? " (completed)" : ""}</option>
              ))}
            </select>
          </div>
          {canUpload && (
            <>
              <input ref={fileInputRef} type="file" multiple style={{ display: "none" }} onChange={(e) => handleFiles(e.target.files)} />
              <button className="tfh-btn tfh-btn-accent" onClick={() => fileInputRef.current?.click()} disabled={uploading || !selectedId}>
                <Upload size={14} /> {uploading ? "Uploading…" : "Upload file"}
              </button>
            </>
          )}
        </div>
      </div>

      {!canManage && selectedProject && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-dim)", background: "var(--raised)", padding: "9px 12px", borderRadius: 10 }}>
          <Lock size={13} /> View only — your admin, team lead, or this project's lead can add files and links here.
        </div>
      )}

      {error && <div style={{ fontSize: 12.5, color: "var(--pri-high)" }}>{error}</div>}

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 30, justifyContent: "center" }}><Spinner /> <span style={{ fontSize: 13, color: "var(--text-dim)" }}>Loading files…</span></div>
      ) : (
        <>
          <div className="tfh-card" style={{ padding: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <FolderOpen size={14} color="var(--accent)" />
              <span style={{ fontSize: 13, fontWeight: 700 }}>Files</span>
              {links.length > 0 && <span className="tfh-chip" style={{ fontSize: 10, background: "var(--raised)", color: "var(--text-dim)" }}>{links.length}</span>}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-faint)", marginBottom: 10 }}>
              {canManage
                ? "Paste the Google Drive link to a file or folder (or a Sheet, or any URL). Give it a label so people know what it is."
                : `Google Drive links for ${selectedProject?.name || "this project"}.`}
            </div>
            <LinksList links={links} canManage={canManage} onAdd={addLink} onRemove={removeLink} />
          </div>

          {/* Files uploaded before uploads were switched off. Shown only if
              there are any, so they stay reachable without inviting more. */}
          {items.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                <FileText size={14} color="var(--accent)" />
                <span style={{ fontSize: 13, fontWeight: 700 }}>{FILE_UPLOADS_ENABLED ? "Uploaded files" : "Uploaded earlier"}</span>
                <span className="tfh-chip" style={{ fontSize: 10, background: "var(--raised)", color: "var(--text-dim)" }}>{items.length}</span>
                {!FILE_UPLOADS_ENABLED && <span style={{ fontSize: 11.5, color: "var(--text-faint)" }}>From before files moved to Google Drive links</span>}
              </div>
              {items.map((doc) => (
                <DocumentRow key={doc.id} doc={doc} workspaceId={workspaceId} projectId={selectedId} canManage={canManage} onRemove={() => remove(doc.id)} />
              ))}
            </div>
          )}
        </>
      )}

      {!loading && (taskFiles.length > 0 || taskLinks.length > 0) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
            <Paperclip size={14} color="var(--accent)" />
            <span style={{ fontSize: 13, fontWeight: 700 }}>From activities</span>
            <span className="tfh-chip" style={{ fontSize: 10, background: "var(--raised)", color: "var(--text-dim)" }}>{taskFiles.length + taskLinks.length}</span>
            <span style={{ fontSize: 11.5, color: "var(--text-faint)" }}>Added to a collab in this project</span>
          </div>
          {taskFiles.map((f) => (
            <DocumentRow
              key={f.id} doc={f} workspaceId={workspaceId} projectId={selectedId}
              taskId={f.taskId} sourceLabel={f.taskTitle} canManage={false} onRemove={() => {}}
            />
          ))}
          {taskLinks.map((l) => (
            <div key={l.id} className="tfh-card" style={{ padding: 14, display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ width: 38, height: 38, borderRadius: 9, background: "var(--raised)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Link2 size={16} color="var(--text-faint)" />
              </div>
              <a href={l.url} target="_blank" rel="noreferrer" style={{ flex: 1, minWidth: 0, textDecoration: "none" }}>
                <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.label || l.url}</div>
                <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>
                  {l.adderName || "Unknown"} · <span style={{ color: "var(--accent)" }}>{l.taskTitle}</span>
                </div>
              </a>
            </div>
          ))}
        </div>
      )}

    </div>
  );
};
