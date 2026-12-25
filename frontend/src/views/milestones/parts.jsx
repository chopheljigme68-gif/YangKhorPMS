// Milestone form and row, project details.
import { useEffect, useRef, useState } from "react";
import {
  Check, Download, FolderKanban, Image as ImageIcon, Link2, Paperclip, Pencil, Plus,
  Trash2, Upload, X,
} from "lucide-react";
import { api } from "../../api.js";
import { assignable, roleLabel } from "../../roles.js";
import { FILE_UPLOADS_ENABLED, HEALTH, PROJECT_STATUSES, PROJECT_TYPES } from "../../lib/constants.js";
import { normalizeUrl } from "../../lib/files.js";
import { dateParts, localDateStr, MONTH_NAMES, WEEKDAY_NAMES } from "../../lib/dates.js";
import { DateField } from "../../components/DateField.jsx";
import { Avatar, Spinner } from "../../components/common.jsx";
import { saveReportBlob } from "../team/reports.jsx";

const MilestoneAttachmentsMini = ({ workspaceId, projectId, milestoneId, attachments, canManage, onAdd, onRemove }) => {
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef(null);

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setUploading(true);
    try {
      for (const file of files) {
        const { attachment } = await api.uploadMilestoneAttachment(workspaceId, projectId, milestoneId, file);
        onAdd(attachment);
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const openFile = async (attachmentId, fileName, isImage) => {
    try {
      const url = await api.getMilestoneAttachmentBlobUrl(workspaceId, projectId, milestoneId, attachmentId);
      const a = document.createElement("a");
      a.href = url;
      if (isImage) a.target = "_blank"; else a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch { /* ignore — row stays put to retry */ }
  };

  const remove = async (id) => {
    await api.deleteMilestoneAttachment(workspaceId, projectId, milestoneId, id);
    onRemove(id);
  };

  return (
    <div style={{ marginTop: 10 }}>
      {(attachments || []).length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: canManage ? 6 : 0 }}>
          {attachments.map((a) => (
            <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 7, padding: "5px 8px", borderRadius: 7, background: "var(--raised)" }}>
              {a.mimeType?.startsWith("image/") ? <ImageIcon size={12} color="var(--text-faint)" /> : <Paperclip size={12} color="var(--text-faint)" />}
              <button type="button" onClick={() => openFile(a.id, a.fileName, a.mimeType?.startsWith("image/"))} style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", fontSize: 12, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.fileName}</button>
              {canManage && <button type="button" onClick={() => remove(a.id)} className="tfh-btn tfh-btn-ghost" style={{ padding: 3 }} aria-label="Remove file"><X size={11} /></button>}
            </div>
          ))}
        </div>
      )}
      {canManage && FILE_UPLOADS_ENABLED && (
        <>
          <input ref={fileInputRef} type="file" multiple style={{ display: "none" }} onChange={(e) => handleFiles(e.target.files)} />
          <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading} className="tfh-btn tfh-btn-ghost" style={{ fontSize: 11, padding: "4px 8px" }}>
            <Upload size={11} /> {uploading ? "Uploading…" : "Add file"}
          </button>
        </>
      )}
    </div>
  );
};

// Who's on a project. PM/BA rights are scoped to the projects they're on, so
// this is where a BA is given a project (assigning a task adds people too).
const ProjectTeam = ({ workspaceId, project, users, onChanged }) => {
  const [members, setMembers] = useState(null);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    api.getProjectMembers(workspaceId, project.id).then((r) => setMembers(r.members)).catch((e) => setError(e.message));
  }, [workspaceId, project.id]);
  const run = async (fn) => {
    setError("");
    try { const r = await fn(); setMembers(r.members); setPick(""); onChanged(); } catch (err) { setError(err.message); }
  };
  if (!members) return error ? <div style={{ fontSize: 12, color: "var(--pri-high)" }}>{error}</div> : <Spinner size={14} />;
  const ids = new Set(members.map((m) => m.id));
  const addable = assignable(users).filter((u) => !ids.has(u.id));
  return (
    <div style={{ marginBottom: 14 }}>
      <label className="tfh-label">Project team</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        {members.map((m) => (
          <span key={m.id} className="tfh-chip" style={{ background: "var(--raised)", color: "var(--text)", gap: 6 }}>
            <Avatar member={m} size={16} /> {m.name}
            {m.id === project.leadId ? <span style={{ color: "var(--accent)", fontWeight: 600 }}>PM</span>
              : m.role && m.role !== "member" ? <span style={{ color: "var(--text-faint)" }}>{roleLabel(m.role)}</span> : null}
            {m.id !== project.leadId && (
              <button type="button" onClick={() => run(() => api.removeProjectMember(workspaceId, project.id, m.id))} aria-label={`Remove ${m.name} from the project`} style={{ background: "none", border: "none", padding: 0, display: "flex", cursor: "pointer" }}>
                <X size={11} color="var(--text-faint)" />
              </button>
            )}
          </span>
        ))}
      </div>
      {addable.length > 0 && (
        <div style={{ display: "flex", gap: 6 }}>
          <select className="tfh-input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Add to project team">
            <option value="">Add someone…</option>
            {addable.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? ` — ${u.title}` : ""}</option>)}
          </select>
          <button type="button" className="tfh-btn" disabled={!pick} onClick={() => run(() => api.addProjectMember(workspaceId, project.id, pick))}>Add</button>
        </div>
      )}
      {error && <div style={{ fontSize: 12, color: "var(--pri-high)", marginTop: 6 }}>{error}</div>}
    </div>
  );
};

export const ProjectDetailsModal = ({ workspaceId, project, users, onClose, onSaved }) => {
  const [reportBusy, setReportBusy] = useState(false);
  const [reportNote, setReportNote] = useState("");
  const downloadReport = async () => {
    setReportBusy(true); setReportNote("");
    try { setReportNote(`Saved ${saveReportBlob(await api.downloadProjectReport(workspaceId, { projectId: project.id }))}`); }
    catch (err) { setReportNote(err.message || "Couldn't build the project report."); }
    finally { setReportBusy(false); }
  };
  const [name, setName] = useState(project.name || "");
  const [description, setDescription] = useState(project.description || "");
  const [deadline, setDeadline] = useState(project.deadline || "");
  const [startDate, setStartDate] = useState(project.hasExplicitStartDate ? project.startDate : "");
  const [details, setDetails] = useState({
    clientName: project.clientName || "", projectType: project.projectType || "new_development",
    status: project.status || "active", health: project.health || "not_assessed", contractRef: project.contractRef || "",
  });
  const setDetail = (k) => (e) => setDetails((d) => ({ ...d, [k]: e.target.value }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const save = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError("");
    try {
      await api.updateProject(workspaceId, project.id, { name: name.trim(), description, deadline: deadline || null, startDate: startDate || null, ...details });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const created = project.createdAt ? milestoneDate(localDateStr(new Date(project.createdAt))) : "";

  return (
    <div className="tfh-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <form onSubmit={save} className="tfh-card tfh-modal-card" style={{ width: "100%", maxWidth: 520, maxHeight: "90vh", overflowY: "auto", padding: 22 }} role="dialog" aria-label={`Project details — ${project.name}`}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <span className="tfh-display" style={{ fontSize: 19, fontWeight: 600 }}>Project details</span>
          <button type="button" className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <label className="tfh-label" htmlFor="proj-edit-name">Project name</label>
        <input id="proj-edit-name" autoFocus className="tfh-input" value={name} onChange={(e) => setName(e.target.value)} style={{ marginBottom: 12 }} />
        <label className="tfh-label" htmlFor="proj-edit-desc">Description</label>
        <textarea id="proj-edit-desc" className="tfh-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} style={{ marginBottom: 12, resize: "vertical" }} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 6 }}>
          <div>
            <label className="tfh-label" htmlFor="proj-edit-start">Start date</label>
            <DateField id="proj-edit-start" value={startDate || ""} onChange={setStartDate} ariaLabel="Project start date" />
          </div>
          <div>
            <label className="tfh-label" htmlFor="proj-edit-deadline">Deadline</label>
            <DateField id="proj-edit-deadline" value={deadline || ""} onChange={setDeadline} ariaLabel="Project deadline" />
          </div>
        </div>
        <div style={{ fontSize: 11, color: "var(--text-faint)", marginBottom: 14 }}>
          Leave the start date blank to use the day the project was created{created ? ` (${created})` : ""}.
          {" "}The project's PM is set by the admin under Team.
        </div>
        <div className="pmy-form-grid">
          <div>
            <label className="tfh-label" htmlFor="proj-client">Client</label>
            <input id="proj-client" className="tfh-input" value={details.clientName} onChange={setDetail("clientName")} placeholder="Internal if blank" />
          </div>
          <div>
            <label className="tfh-label" htmlFor="proj-ref">Contract / ToR reference</label>
            <input id="proj-ref" className="tfh-input" value={details.contractRef} onChange={setDetail("contractRef")} />
          </div>
          <div>
            <label className="tfh-label" htmlFor="proj-type">Type</label>
            <select id="proj-type" className="tfh-input" value={details.projectType} onChange={setDetail("projectType")}>
              {Object.entries(PROJECT_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <div>
            <label className="tfh-label" htmlFor="proj-status">Status</label>
            <select id="proj-status" className="tfh-input" value={details.status} onChange={setDetail("status")} disabled={Boolean(project.completedAt)}>
              {Object.entries(PROJECT_STATUSES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <div>
            <label className="tfh-label" htmlFor="proj-health">Health</label>
            <select id="proj-health" className="tfh-input" value={details.health} onChange={setDetail("health")}>
              {Object.entries(HEALTH).map(([id, h]) => <option key={id} value={id}>{h.label}</option>)}
            </select>
          </div>
        </div>
        {project.completedAt && <div style={{ fontSize: 11, color: "var(--text-faint)", margin: "-6px 0 12px" }}>Completed — reopen it from the sidebar to change its status.</div>}
        <ProjectTeam workspaceId={workspaceId} project={project} users={users || []} onChanged={onSaved} />
        {error && <div role="alert" style={{ fontSize: 12, color: "var(--pri-high)", marginBottom: 12 }}>{error}</div>}
        {reportNote && <div style={{ fontSize: 11.5, color: reportNote.startsWith("Saved") ? "var(--stage-done)" : "var(--pri-high)", marginBottom: 10 }}>{reportNote}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", borderTop: "1px solid var(--line)", paddingTop: 14 }}>
          {/* The whole project's history as a Word document, in date order.
              Date-ranged copies are on the Team page. */}
          <button
            type="button" className="tfh-btn tfh-btn-ghost" onClick={downloadReport} disabled={reportBusy}
            style={{ marginRight: "auto" }} title="Every activity on this project, in date order, as a Word document"
          >
            <Download size={13} /> {reportBusy ? "Building…" : "Project report"}
          </button>
          <button type="button" className="tfh-btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="tfh-btn tfh-btn-accent" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </div>
  );
};

// "Wed 30 Sept 2026". Milestones span years, so unlike the agenda headings
// this one carries the year. Day-first, built by hand (see dayAndDate).
const milestoneDate = (dateStr) => {
  const p = dateParts(dateStr);
  return p ? `${WEEKDAY_NAMES[p.weekday]} ${p.d} ${MONTH_NAMES[p.m - 1]} ${p.y}` : "";
};

// "Today", "in 5 days", "12 days ago" — how far a milestone is from today,
// counted on calendar dates at UTC noon so no timezone can shift it a day.
export const daysFromToday = (dateStr) => {
  const p = dateParts(dateStr);
  if (!p) return null;
  const t = dateParts(localDateStr());
  return Math.round((Date.UTC(p.y, p.m - 1, p.d, 12) - Date.UTC(t.y, t.m - 1, t.d, 12)) / 86400000);
};

export const relativeDay = (n) => {
  if (n == null) return "";
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
};

const EMPTY_MILESTONE_FORM = { targetDate: "", title: "", projectId: "", description: "", linkLabel: "", linkUrl: "" };

export const MilestoneForm = ({ initial, projects, submitLabel, busyLabel, onSubmit, onCancel, existingLinks, onRemoveExistingLink, autoFocusTitle }) => {
  const [form, setForm] = useState(() => ({ ...EMPTY_MILESTONE_FORM, ...initial }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

  // When the sidebar project changes, a blank add-form follows it — but never
  // overwrite a project someone has already picked here.
  useEffect(() => {
    if (initial?.projectId && !form.projectId) setForm((f) => ({ ...f, projectId: initial.projectId }));
  }, [initial?.projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const missing = [
    !form.targetDate && "the date",
    !form.title.trim() && "a title",
    !form.projectId && "the project",
  ].filter(Boolean);
  const linkHalfFilled = Boolean(form.linkLabel.trim()) && !form.linkUrl.trim();

  const submit = async (e) => {
    e.preventDefault();
    if (missing.length) { setError(`Please add ${missing.join(", ").replace(/, ([^,]*)$/, " and $1")}.`); return; }
    if (linkHalfFilled) { setError("Paste the link (https://…) for the file, or clear its name."); return; }
    setBusy(true);
    setError("");
    try {
      await onSubmit({
        targetDate: form.targetDate,
        title: form.title.trim(),
        projectId: form.projectId,
        description: form.description.trim(),
        link: form.linkUrl.trim() ? { label: form.linkLabel.trim(), url: normalizeUrl(form.linkUrl) } : null,
      });
      if (!onCancel) setForm((f) => ({ ...EMPTY_MILESTONE_FORM, projectId: f.projectId })); // add-form: ready for the next one, same project
    } catch (err) {
      setError(err.message || "Couldn't save the milestone.");
    } finally {
      setBusy(false);
    }
  };

  const active = projects.filter((p) => !p.completedAt || p.id === form.projectId);

  return (
    <form onSubmit={submit} className="tfh-milestone-form" noValidate>
      <div className="tfh-milestone-grid">
        <div>
          <label className="tfh-label" htmlFor="ms-date">Date of milestone</label>
          <DateField id="ms-date" value={form.targetDate} onChange={set("targetDate")} ariaLabel="Date of milestone" />
        </div>
        <div>
          <label className="tfh-label" htmlFor="ms-title">Milestone title</label>
          <input
            id="ms-title" className="tfh-input" placeholder="e.g. Cabinet approval received"
            value={form.title} onChange={(e) => set("title")(e.target.value)} autoFocus={autoFocusTitle}
          />
        </div>
        <div>
          <label className="tfh-label" htmlFor="ms-project">Project name</label>
          <select id="ms-project" className="tfh-input" value={form.projectId} onChange={(e) => set("projectId")(e.target.value)}>
            <option value="" disabled>Select a project…</option>
            {active.map((p) => <option key={p.id} value={p.id}>{p.name}{p.completedAt ? " (completed)" : ""}</option>)}
          </select>
        </div>
        <div className="tfh-milestone-details">
          <label className="tfh-label" htmlFor="ms-details">Details of milestone</label>
          <textarea
            id="ms-details" className="tfh-input" rows={2} placeholder="What was achieved, decided or delivered"
            value={form.description} onChange={(e) => set("description")(e.target.value)} style={{ resize: "vertical" }}
          />
        </div>
        <div>
          <label className="tfh-label" htmlFor="ms-link-label">Link to file</label>
          <input
            id="ms-link-label" className="tfh-input" placeholder="File name (optional)"
            value={form.linkLabel} onChange={(e) => set("linkLabel")(e.target.value)}
          />
        </div>
        <div>
          <label className="tfh-label" htmlFor="ms-link-url">Google Drive link</label>
          <input
            id="ms-link-url" className="tfh-input" placeholder="https://…" inputMode="url"
            value={form.linkUrl} onChange={(e) => set("linkUrl")(e.target.value)}
          />
        </div>
      </div>

      {existingLinks?.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
          {existingLinks.map((l) => (
            <span key={l.id} className="tfh-chip" style={{ background: "var(--raised)", color: "var(--accent)", gap: 6, maxWidth: 280 }}>
              <Link2 size={11} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.label}</span>
              <button
                type="button" onClick={() => onRemoveExistingLink(l.id)} className="tfh-btn tfh-btn-ghost"
                style={{ padding: 1 }} aria-label={`Remove link ${l.label}`} title="Remove this link"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && <div role="alert" style={{ fontSize: 12, color: "var(--pri-high)", marginTop: 12 }}>{error}</div>}

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
        {onCancel
          ? <button type="button" className="tfh-btn" onClick={onCancel} disabled={busy}>Cancel</button>
          : (form.title || form.description || form.linkUrl || form.linkLabel || form.targetDate) && (
            <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => { setForm((f) => ({ ...EMPTY_MILESTONE_FORM, projectId: f.projectId })); setError(""); }} disabled={busy}>Clear</button>
          )}
        <button className="tfh-btn tfh-btn-accent" disabled={busy}>
          {onCancel ? <Check size={14} /> : <Plus size={14} />} {busy ? busyLabel : submitLabel}
        </button>
      </div>
    </form>
  );
};

export const MilestoneRow = ({ milestone, projects, canManage, workspaceId, onSave, onDelete, onRemoveLink, onAttachmentsChange }) => {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const n = daysFromToday(milestone.targetDate);
  const isPast = n != null && n < 0;

  if (editing) {
    return (
      <div className="tfh-card" style={{ padding: 16, borderColor: "var(--accent)" }}>
        <MilestoneForm
          initial={{
            targetDate: milestone.targetDate || "", title: milestone.title, projectId: milestone.projectId,
            description: milestone.description || "",
          }}
          projects={projects}
          existingLinks={milestone.links}
          onRemoveExistingLink={(linkId) => onRemoveLink(milestone, linkId)}
          submitLabel="Save" busyLabel="Saving…" autoFocusTitle
          onCancel={() => setEditing(false)}
          onSubmit={async (values) => { await onSave(milestone, values); setEditing(false); }}
        />
      </div>
    );
  }

  return (
    <div className={`tfh-milestone-row ${isPast ? "past" : ""}`}>
      <div className="tfh-milestone-when">
        <div className="tfh-mono" style={{ fontSize: 12, fontWeight: 600, color: isPast ? "var(--text-dim)" : "var(--accent)" }}>
          {milestone.targetDate ? milestoneDate(milestone.targetDate) : "No date"}
        </div>
        {n != null && <div style={{ fontSize: 11, color: n === 0 ? "var(--accent)" : "var(--text-faint)", marginTop: 2 }}>{relativeDay(n)}</div>}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{milestone.title}</span>
          <span className="tfh-chip" style={{ background: "var(--raised)", color: "var(--text-dim)", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={milestone.projectName}>
            <FolderKanban size={10} /> {milestone.projectName}
          </span>
        </div>
        {milestone.description && (
          <div style={{ fontSize: 12.5, color: "var(--text-dim)", lineHeight: 1.5, marginTop: 4, whiteSpace: "pre-wrap" }}>{milestone.description}</div>
        )}
        {(milestone.links || []).length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
            {milestone.links.map((l) => (
              <a
                key={l.id} href={normalizeUrl(l.url)} target="_blank" rel="noopener noreferrer"
                className="tfh-chip tfh-milestone-link" title={l.url}
              >
                <Link2 size={11} /> <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.label}</span>
              </a>
            ))}
          </div>
        )}
        {(milestone.attachments || []).length > 0 && (
          <MilestoneAttachmentsMini
            workspaceId={workspaceId} projectId={milestone.projectId} milestoneId={milestone.id}
            attachments={milestone.attachments} canManage={canManage}
            onAdd={(a) => onAttachmentsChange(milestone, [...milestone.attachments, a])}
            onRemove={(id) => onAttachmentsChange(milestone, milestone.attachments.filter((a) => a.id !== id))}
          />
        )}
        {error && <div style={{ fontSize: 11.5, color: "var(--pri-high)", marginTop: 6 }}>{error}</div>}
      </div>

      {canManage && (
        <div style={{ display: "flex", gap: 2, flexShrink: 0, alignItems: "flex-start" }}>
          {confirmDelete ? (
            <>
              <button
                className="tfh-btn tfh-btn-danger" style={{ fontSize: 11, padding: "4px 9px" }} disabled={deleting}
                onClick={async () => {
                  setDeleting(true); setError("");
                  try { await onDelete(milestone); } catch (err) { setError(err.message); setDeleting(false); setConfirmDelete(false); }
                }}
              >
                {deleting ? "Deleting…" : "Delete"}
              </button>
              <button className="tfh-btn tfh-btn-ghost" style={{ fontSize: 11, padding: "4px 8px" }} onClick={() => setConfirmDelete(false)} disabled={deleting}>Keep</button>
            </>
          ) : (
            <>
              <button className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={() => setEditing(true)} aria-label={`Edit ${milestone.title}`} title="Edit"><Pencil size={13} /></button>
              <button className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={() => setConfirmDelete(true)} aria-label={`Delete ${milestone.title}`} title="Delete"><Trash2 size={13} /></button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
