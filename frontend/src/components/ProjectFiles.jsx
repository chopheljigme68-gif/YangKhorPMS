// A project's files: rows and the board's files panel.
import { useEffect, useState } from "react";
import { AlertTriangle, Download, FileText, FolderOpen, Image as ImageIcon, Link2, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { normalizeUrl } from "../lib/files.js";
import { Spinner } from "./common.jsx";

/* ------------------------------------------------------------------ */
/* Files view — project-level reference documents, not tied to a task    */
/* ------------------------------------------------------------------ */
export const DocumentRow = ({ doc, workspaceId, projectId, canManage, onRemove, taskId, sourceLabel }) => {
  const isImage = doc.mimeType.startsWith("image/");
  const sizeLabel = doc.sizeBytes > 1024 * 1024 ? `${(doc.sizeBytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(doc.sizeBytes / 1024))} KB`;

  const [error, setError] = useState("");

  const openOrDownload = async () => {
    setError("");
    // The row already knows the bytes are gone — say so rather than making
    // a request that will 404.
    if (doc.missing) {
      setError("This file is missing from the server's storage and needs re-uploading.");
      return;
    }
    try {
      const url = taskId
        ? await api.getAttachmentBlobUrl(workspaceId, projectId, taskId, doc.id)
        : await api.getDocumentBlobUrl(workspaceId, projectId, doc.id);
      const a = document.createElement("a");
      a.href = url;
      if (isImage || doc.mimeType === "application/pdf") a.target = "_blank"; else a.download = doc.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) {
      // Was a silent catch, which is why a failing click looked like
      // nothing happening at all.
      setError(err.message || "Couldn't open this file.");
    }
  };

  return (
    <div className="tfh-card" style={{ padding: 14, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", borderColor: doc.missing ? "var(--pri-medium)" : undefined }}>
      <div style={{ width: 38, height: 38, borderRadius: 9, background: "var(--raised)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        {doc.missing
          ? <AlertTriangle size={16} color="var(--pri-medium)" />
          : isImage ? <ImageIcon size={16} color="var(--text-faint)" /> : <FileText size={16} color="var(--text-faint)" />}
      </div>
      <button type="button" onClick={openOrDownload} style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", cursor: "pointer", padding: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{doc.fileName}</div>
        <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>
          {sizeLabel} · {doc.uploaderName || "Unknown"} · {new Date(doc.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          {sourceLabel && <span style={{ color: "var(--accent)" }}> · {sourceLabel}</span>}
          {doc.missing && <span style={{ color: "var(--pri-medium)", fontWeight: 600 }}> · file missing from storage</span>}
        </div>
      </button>
      <button type="button" onClick={openOrDownload} className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} aria-label="Download"><Download size={14} color="var(--text-faint)" /></button>
      {canManage && <button type="button" onClick={onRemove} className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} aria-label="Delete"><Trash2 size={14} color="var(--text-faint)" /></button>}
      {error && <div style={{ flexBasis: "100%", fontSize: 11.5, color: "var(--pri-high)", lineHeight: 1.4 }}>{error}</div>}
    </div>
  );
};

export const BoardFilesPanel = ({ workspaceId, projectId, projectName, onOpenFiles }) => {
  const [docs, setDocs] = useState([]);
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([api.getDocuments(workspaceId, projectId), api.getProjectLinks(workspaceId, projectId)])
      .then(([d, l]) => { if (!cancelled) { setDocs(d.documents); setLinks(l.links); } })
      .catch(() => { if (!cancelled) { setDocs([]); setLinks([]); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [workspaceId, projectId]);

  const total = docs.length + links.length;

  const [openError, setOpenError] = useState("");

  const openDoc = async (doc) => {
    setOpenError("");
    if (doc.missing) {
      setOpenError(`"${doc.fileName}" is no longer in storage — it needs re-uploading.`);
      return;
    }
    try {
      const url = await api.getDocumentBlobUrl(workspaceId, projectId, doc.id);
      const a = document.createElement("a");
      a.href = url;
      if ((doc.mimeType || "").startsWith("image/")) a.target = "_blank"; else a.download = doc.fileName;
      document.body.appendChild(a); a.click(); a.remove();
      // The blob stays in memory until revoked; the click has already been
      // handed off by the time this runs.
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) {
      // This used to be an empty catch, so a failed open did NOTHING
      // visible — the "I click these files and they don't open" report.
      setOpenError(err.message || `Couldn't open "${doc.fileName}".`);
    }
  };

  return (
    <div className="tfh-card" style={{ padding: 12, display: "flex", flexDirection: "column", minHeight: 200 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
        <FolderOpen size={13} color="var(--accent)" />
        <span style={{ fontSize: 12.5, fontWeight: 700 }}>Files</span>
        {total > 0 && <span className="tfh-chip tfh-mono" style={{ background: "var(--raised)", color: "var(--text-dim)", fontSize: 10.5 }}>{total}</span>}
        <button
          onClick={onOpenFiles} className="tfh-btn tfh-btn-ghost"
          style={{ marginLeft: "auto", fontSize: 10.5, padding: "2px 7px" }}
          title={`Manage files for ${projectName || "this project"}`}
        >
          Manage
        </button>
      </div>

      {openError && (
        <div style={{ fontSize: 11, color: "var(--pri-high)", marginBottom: 8, lineHeight: 1.4 }}>{openError}</div>
      )}
      {loading ? (
        <div style={{ padding: "14px 4px", textAlign: "center" }}><Spinner size={16} /></div>
      ) : total === 0 ? (
        <div style={{ fontSize: 11.5, color: "var(--text-faint)", padding: "4px 4px", lineHeight: 1.5 }}>
          No files on this project yet.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 4, overflowY: "auto" }}>
          {docs.map((d) => (
            <button
              key={d.id} onClick={() => openDoc(d)} className="tfh-search-result"
              style={{ padding: "6px 8px", gap: 7, opacity: d.missing ? 0.6 : 1 }}
              title={d.missing ? `${d.fileName} — file missing from storage` : d.fileName}
            >
              {d.missing
                ? <AlertTriangle size={12} color="var(--pri-medium)" style={{ flexShrink: 0 }} />
                : (d.mimeType || "").startsWith("image/") ? <ImageIcon size={12} color="var(--text-faint)" style={{ flexShrink: 0 }} /> : <FileText size={12} color="var(--text-faint)" style={{ flexShrink: 0 }} />}
              <span style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.fileName}</span>
            </button>
          ))}
          {links.map((l) => (
            <a
              key={l.id} href={normalizeUrl(l.url)} target="_blank" rel="noopener noreferrer"
              className="tfh-search-result" style={{ padding: "6px 8px", gap: 7, textDecoration: "none" }} title={l.url}
            >
              <Link2 size={12} color="var(--accent)" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 12, color: "var(--accent)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.label}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
};
