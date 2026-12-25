// Project list, folders and first-project screen.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArchiveRestore, ChevronDown, ChevronRight, ChevronUp, Folder, FolderCheck, FolderKanban, FolderOpen,
  FolderPlus, LogOut, Pencil, Search, Trash2, X,
} from "lucide-react";
import { api } from "../../api.js";
import { canDeleteProject, canPlanProject } from "../../roles.js";
import { getSocket } from "../../socket.js";
import { DateField } from "../DateField.jsx";
import { Logo } from "../common.jsx";
import { NewProjectButton } from "../../views/BoardView.jsx";

/* ------------------------------------------------------------------ */
/* Project switcher + first-run project creation screen                  */
/* ------------------------------------------------------------------ */
const PROJECT_LIST_OPEN_KEY = "pmyangkhor.sidebar.projectsOpen";

export const SIDEBAR_WIDTH_KEY = "pmyangkhor.sidebar.width";

export const SIDEBAR_DEFAULT_WIDTH = 216;

export const SIDEBAR_MIN_WIDTH = 160;

export const SIDEBAR_MAX_WIDTH = 420;

export const clampSidebarWidth = (w) => Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(w)));

const ProjectRow = ({ project, active, canManage, canComplete, onSelect, onEdit, onDelete, onToggleComplete, dragProps, dragging, dropHint }) => {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isCompleted = Boolean(project.completedAt);

  const confirmDelete = async () => {
    setBusy(true); setError("");
    try { await onDelete(project.id); }
    catch (err) { setError(err.message || "Couldn't delete."); setBusy(false); setConfirming(false); }
  };

  if (confirming) {
    return (
      <div style={{ padding: "6px 8px", borderRadius: 8, background: "var(--raised)", border: "1px solid var(--pri-high)" }}>
        <div style={{ fontSize: 11, color: "var(--text)", marginBottom: 6, lineHeight: 1.4 }}>
          Delete <strong>{project.name}</strong>? Its tasks, milestones and files go too.
          {!isCompleted && canComplete && <> If it's finished, drag it to <strong>Completed Projects</strong> instead — nothing is lost.</>}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="tfh-btn tfh-btn-danger" style={{ fontSize: 11, padding: "3px 8px" }} disabled={busy} onClick={confirmDelete}>
            {busy ? "Deleting…" : "Delete"}
          </button>
          <button className="tfh-btn tfh-btn-ghost" style={{ fontSize: 11, padding: "3px 8px" }} disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
        </div>
        {error && <div style={{ fontSize: 10.5, color: "var(--pri-high)", marginTop: 5 }}>{error}</div>}
      </div>
    );
  }

  const draggable = Boolean(dragProps?.draggable);
  return (
    <div className={`tfh-project-row ${dropHint ? "tfh-drop-hint" : ""}`} style={{ display: "flex", alignItems: "center", gap: 2, opacity: dragging ? 0.45 : 1 }}>
      <button
        onClick={() => onSelect(project.id)}
        {...dragProps}
        className={`tfh-nav-item ${active ? "active" : ""}`}
        style={{ fontSize: 12.5, padding: "7px 10px", flex: 1, minWidth: 0, cursor: draggable ? "grab" : "pointer" }}
        title={draggable
          ? `${project.name} — drag to reorder, or onto ${isCompleted ? "All projects to reopen it" : "Completed Projects when it's finished"}`
          : project.name}
      >
        <span style={{ width: 6, height: 6, borderRadius: 999, background: isCompleted ? "var(--success)" : "var(--stage-progress)", flexShrink: 0 }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: isCompleted ? "var(--text-dim)" : undefined }}>{project.name}</span>
      </button>
      {(canManage || canComplete) && (
        <div className="tfh-project-actions" style={{ display: "flex", gap: 1, flexShrink: 0 }}>
          {/* The keyboard / touch way to do what the drag does — a drag
              alone would leave anyone without a mouse unable to file it. */}
          {canComplete && (
            <button
              className="tfh-btn tfh-btn-ghost" style={{ padding: 4 }}
              onClick={(e) => { e.stopPropagation(); onToggleComplete(project, !isCompleted); }}
              aria-label={isCompleted ? `Move ${project.name} back to projects` : `Move ${project.name} to Completed Projects`}
              title={isCompleted ? "Move back to projects" : "Move to Completed Projects"}
            >
              {isCompleted ? <ArchiveRestore size={11} color="var(--text-faint)" /> : <FolderCheck size={11} color="var(--text-faint)" />}
            </button>
          )}
          {canComplete && (
            <button
              className="tfh-btn tfh-btn-ghost" style={{ padding: 4 }}
              onClick={(e) => { e.stopPropagation(); onEdit(project); }}
              aria-label={`Edit ${project.name}`} title="Name, dates and description"
            >
              <Pencil size={11} color="var(--text-faint)" />
            </button>
          )}
          {canManage && (
            <button
              className="tfh-btn tfh-btn-ghost" style={{ padding: 4 }}
              onClick={(e) => { e.stopPropagation(); setConfirming(true); }}
              aria-label={`Delete ${project.name}`} title="Delete"
            >
              <Trash2 size={11} color="var(--text-faint)" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// Inline name box for creating/renaming a folder, like VS Code's explorer:
// Enter or click away saves, Escape cancels.
const FolderNameInput = ({ initial, onDone, placeholder }) => {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (v) => { if (done.current) return; done.current = true; onDone(v); };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 8px", flex: 1 }}>
      <Folder size={13} color="var(--text-faint)" style={{ flexShrink: 0 }} />
      <input
        autoFocus className="tfh-input" value={value} placeholder={placeholder} maxLength={80}
        style={{ padding: "3px 6px", fontSize: 12.5 }}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); finish(value); }
          if (e.key === "Escape") { e.preventDefault(); finish(initial); }
        }}
        onBlur={() => finish(value)}
        aria-label={placeholder || "Folder name"}
      />
    </div>
  );
};

const FOLDERS_CLOSED_KEY = "pmyangkhor.sidebar.closedFolders";

// canManage = may change the shared structure (create, order, folders): admin or PM.
export const ProjectsSidebarList = ({ projects, activeFilter, onSelectProject, canManage, viewer, onCreateProject, onReorder, onDeleteProject, onSetComplete, onEditProject, workspaceId, onProjectsChanged }) => {
  const [folders, setFolders] = useState([]);
  const loadFolders = useCallback(() => {
    if (!workspaceId) return;
    api.getProjectFolders(workspaceId).then((r) => setFolders(r.folders || [])).catch(() => {});
  }, [workspaceId]);
  useEffect(() => {
    loadFolders();
    const socket = getSocket();
    socket?.on("projects:changed", loadFolders);
    return () => socket?.off("projects:changed", loadFolders);
  }, [loadFolders]);
  // Which folders are collapsed — per browser, like an editor's explorer.
  const [closedFolders, setClosedFolders] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem(FOLDERS_CLOSED_KEY) || "[]")); } catch { return new Set(); }
  });
  const toggleFolder = (id) => setClosedFolders((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    try { localStorage.setItem(FOLDERS_CLOSED_KEY, JSON.stringify([...next])); } catch { /* private mode */ }
    return next;
  });
  const [creatingIn, setCreatingIn] = useState(undefined); // undefined = not creating; null = at the top; id = inside
  const [renamingId, setRenamingId] = useState(null);
  const [armedDelete, setArmedDelete] = useState(null);
  useEffect(() => { if (!armedDelete) return; const t = setTimeout(() => setArmedDelete(null), 3000); return () => clearTimeout(t); }, [armedDelete]);
  const folderIds = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  // A folder id that no longer exists counts as "top level", so nothing can
  // vanish from the sidebar because its folder was deleted elsewhere.
  const folderOf = (p) => (p.folderId && folderIds.has(p.folderId) ? p.folderId : null);
  const parentOf = (f) => (f.parentId && folderIds.has(f.parentId) ? f.parentId : null);
  const isInside = (folderId, maybeAncestorId) => {
    for (let c = folderId, g = 0; c && g < 100; g++) {
      if (c === maybeAncestorId) return true;
      c = parentOf(folders.find((f) => f.id === c) || {});
    }
    return false;
  };
  const organise = async (fn, failText) => {
    try { await fn(); loadFolders(); onProjectsChanged?.(); }
    catch (err) { flash(err.message || failText, null); }
  };
  const moveProjectToFolder = (p, folderId) => {
    if ((folderOf(p) || null) === (folderId || null)) return;
    const target = folders.find((f) => f.id === folderId);
    organise(async () => {
      await api.assignProjectFolder(workspaceId, p.id, folderId);
      flash(target ? `“${p.name}” moved to ${target.name}` : `“${p.name}” moved to the top level`,
        () => organise(() => api.assignProjectFolder(workspaceId, p.id, folderOf(p)), "Couldn't undo."));
    }, "Couldn't move that project.");
  };
  const moveFolder = (f, parentId) => {
    if ((parentOf(f) || null) === (parentId || null) || f.id === parentId || (parentId && isInside(parentId, f.id))) return;
    organise(() => api.updateProjectFolder(workspaceId, f.id, { parentId: parentId || null }), "Couldn't move that folder.");
  };

  // Collapsed by default — the list opens on demand (see the render below).
  // The user's own last choice is remembered, per browser.
  const [expanded, setExpanded] = useState(() => {
    try { return localStorage.getItem(PROJECT_LIST_OPEN_KEY) === "1"; } catch { return false; }
  });
  const [showCompleted, setShowCompleted] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef(null);

  const setExpandedPersisted = (next) => {
    setExpanded((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      try { localStorage.setItem(PROJECT_LIST_OPEN_KEY, value ? "1" : "0"); } catch { /* private mode — in-memory only */ }
      return value;
    });
  };

  // drag = { id, from: "active" | "completed" } while something is held.
  const [drag, setDrag] = useState(null);
  const [order, setOrder] = useState(null); // optimistic order of active-project ids while reordering
  const [hot, setHot] = useState(null); // "completed" | "all" — the folder row lit up as a drop target
  const dropped = useRef(false);
  // "Moved X to Completed Projects · Undo" — a drag is quick and easy to do
  // by accident, so the undo is one click away for a few seconds.
  const [notice, setNotice] = useState(null);
  const noticeTimer = useRef(null);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  const needle = query.trim().toLowerCase();
  const matches = (p) => !needle || String(p.name || "").toLowerCase().includes(needle);
  const allActive = projects.filter((p) => !p.completedAt);
  const allCompleted = projects.filter((p) => p.completedAt);
  const active = allActive.filter(matches);
  const completed = allCompleted.filter(matches)
    // Most recently finished first: that's the one you're likely looking for.
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
  const searching = needle.length > 0;

  const orderedActive = order
    ? order.map((id) => active.find((p) => p.id === id)).filter(Boolean)
    : active;

  // Who may file a project: the server's rule (requireProjectManager) —
  // workspace admin/lead, or that project's own lead.
  const canCompleteProject = (p) => canPlanProject(viewer, p);
  const canReorder = canManage && !searching;

  const flash = (text, undo) => {
    window.clearTimeout(noticeTimer.current);
    setNotice({ text, undo });
    noticeTimer.current = window.setTimeout(() => setNotice(null), 7000);
  };

  const setComplete = async (project, complete, { withUndo = true } = {}) => {
    try {
      await onSetComplete(project.id, complete);
      if (complete) setShowCompleted(false); // filed away, out of sight — that's the point
      if (withUndo) {
        flash(
          complete ? `“${project.name}” moved to Completed Projects` : `“${project.name}” is back in your projects`,
          () => setComplete(project, !complete, { withUndo: false })
        );
      } else {
        setNotice(null);
      }
    } catch (err) {
      flash(err.message || "Couldn't move that project.", null);
    }
  };

  const startFolderDrag = (e, f) => {
    e.stopPropagation();
    dropped.current = false;
    try { e.dataTransfer.setData("text/plain", f.id); e.dataTransfer.effectAllowed = "move"; } catch { /* old browsers */ }
    setDrag({ id: f.id, from: "folder" });
  };
  // A folder row as a drop target: projects go in; folders nest.
  const folderDropTarget = (f) => ({
    onDragOver: (e) => {
      if (!drag || !canManage) return;
      const ok = drag.from === "active" || (drag.from === "folder" && drag.id !== f.id && !isInside(f.id, drag.id));
      if (!ok) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      if (hot !== `folder:${f.id}`) setHot(`folder:${f.id}`);
    },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHot((h) => (h === `folder:${f.id}` ? null : h)); },
    onDrop: (e) => {
      if (!drag) return;
      e.preventDefault(); e.stopPropagation();
      dropped.current = true;
      const held = drag;
      setOrder(null); setDrag(null); setHot(null);
      if (held.from === "active") { const p = projects.find((x) => x.id === held.id); if (p) moveProjectToFolder(p, f.id); }
      if (held.from === "folder") { const src = folders.find((x) => x.id === held.id); if (src) moveFolder(src, f.id); }
      // Dropping INTO a closed folder opens it, so you see where it went.
      if (closedFolders.has(f.id)) toggleFolder(f.id);
    },
  });

  const startDrag = (e, p, from) => {
    dropped.current = false;
    // Firefox won't start a drag without data on the transfer.
    try { e.dataTransfer.setData("text/plain", p.id); e.dataTransfer.effectAllowed = "move"; } catch { /* old browsers */ }
    setDrag({ id: p.id, from });
    if (from === "active" && canReorder && !order) setOrder(allActive.map((x) => x.id));
  };
  const endDrag = () => {
    // Let go somewhere that isn't a target: put the list back as it was
    // rather than leave an unsaved order on screen.
    if (!dropped.current) setOrder(null);
    setDrag(null);
    setHot(null);
  };

  // Over another ACTIVE project: reorder live (active drags), or accept a
  // completed project being dragged back out.
  const overActiveRow = (e, overId) => {
    if (!drag) return;
    if (drag.from === "completed") { e.preventDefault(); setHot("all"); return; }
    if (!canReorder) return;
    e.preventDefault();
    if (drag.id === overId) return;
    setOrder((prev) => {
      const base = prev || allActive.map((p) => p.id);
      const from = base.indexOf(drag.id);
      const to = base.indexOf(overId);
      if (from === -1 || to === -1) return base;
      const next = [...base];
      next.splice(from, 1);
      next.splice(to, 0, drag.id);
      return next;
    });
  };
  const dropOnActiveRow = (e, overId) => {
    e.preventDefault();
    e.stopPropagation();
    dropped.current = true;
    const held = drag && projects.find((p) => p.id === drag.id);
    const over = projects.find((p) => p.id === overId);
    if (held && drag.from === "completed") setComplete(held, false);
    else {
      if (order && onReorder) onReorder(order);
      // Dropped on a project inside another folder: it joins that folder,
      // the way a file dropped beside others in VS Code joins their folder.
      if (held && over && canManage && folderOf(held) !== folderOf(over)) moveProjectToFolder(held, folderOf(over));
    }
    setDrag(null); setHot(null);
  };

  const dropTarget = (kind) => ({
    onDragOver: (e) => {
      if (!drag) return;
      const heldProject = projects.find((p) => p.id === drag.id);
      const heldFolder = folders.find((f) => f.id === drag.id);
      const accepts = kind === "completed"
        ? drag.from === "active"
        : drag.from === "completed"
          || (canManage && drag.from === "active" && heldProject && folderOf(heldProject))
          || (canManage && drag.from === "folder" && heldFolder && parentOf(heldFolder));
      if (!accepts) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (hot !== kind) setHot(kind);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setHot((h) => (h === kind ? null : h));
    },
    onDrop: (e) => {
      if (!drag) return;
      e.preventDefault();
      dropped.current = true;
      const held = projects.find((p) => p.id === drag.id);
      const heldFolder = folders.find((f) => f.id === drag.id);
      setOrder(null); // a reorder shuffled on the way here is not what was asked for
      setDrag(null); setHot(null);
      if (heldFolder && kind === "all") { moveFolder(heldFolder, null); return; }
      if (!held) return;
      if (kind === "completed" && drag.from === "active") setComplete(held, true);
      if (kind === "all" && drag.from === "completed") setComplete(held, false);
      if (kind === "all" && drag.from === "active") moveProjectToFolder(held, null);
    },
  });

  const rowFor = (p, from) => {
    const mayDrag = from === "active" ? (canReorder || canCompleteProject(p)) : canCompleteProject(p);
    return (
      <ProjectRow
        key={p.id} project={p} active={activeFilter === p.id}
        canManage={canDeleteProject(viewer, p)} canComplete={canCompleteProject(p)}
        onSelect={onSelectProject} onEdit={onEditProject} onDelete={onDeleteProject}
        onToggleComplete={(proj, complete) => setComplete(proj, complete)}
        dragging={drag?.id === p.id}
        dragProps={mayDrag ? {
          draggable: true,
          onDragStart: (e) => startDrag(e, p, from),
          onDragEnd: endDrag,
          ...(from === "active" ? { onDragOver: (e) => overActiveRow(e, p.id), onDrop: (e) => dropOnActiveRow(e, p.id) } : {}),
        } : {}}
      />
    );
  };

  // Projects in a folder, recursively — the count shown on the folder.
  const countIn = (folderId) =>
    orderedActive.filter((p) => folderOf(p) === folderId).length
    + folders.filter((f) => parentOf(f) === folderId).reduce((n, f) => n + countIn(f.id), 0);

  const submitNewFolder = (name) => {
    const parentId = creatingIn;
    setCreatingIn(undefined);
    if (!name.trim()) return;
    if (parentId && closedFolders.has(parentId)) toggleFolder(parentId);
    organise(() => api.createProjectFolder(workspaceId, name.trim(), parentId), "Couldn't create the folder.");
  };

  // One level of the explorer: folders first (A–Z), then projects — the
  // order VS Code uses.
  const renderLevel = (parentId, depth) => {
    const subFolders = folders.filter((f) => parentOf(f) === parentId)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const here = orderedActive.filter((p) => folderOf(p) === parentId);
    return (
      <>
        {creatingIn === parentId && (
          <div>
            <FolderNameInput initial="" onDone={submitNewFolder} placeholder="Folder name" />
          </div>
        )}
        {subFolders.map((f) => {
          const open = !closedFolders.has(f.id);
          const isHot = hot === `folder:${f.id}`;
          return (
            <React.Fragment key={f.id}>
              <div
                className={`tfh-project-row pmy-folder-row ${isHot ? "tfh-drop-target hot" : ""}`}
                style={{ opacity: drag?.id === f.id ? 0.45 : 1 }}
                {...folderDropTarget(f)}
              >
                {renamingId === f.id ? (
                  <FolderNameInput
                    initial={f.name}
                    onDone={(name) => {
                      setRenamingId(null);
                      if (name.trim() && name.trim() !== f.name) organise(() => api.updateProjectFolder(workspaceId, f.id, { name: name.trim() }), "Couldn't rename the folder.");
                    }}
                  />
                ) : (
                  <button
                    className="tfh-nav-item"
                    style={{ fontSize: 12.5, padding: "6px 8px", flex: 1, minWidth: 0, cursor: canManage ? "grab" : "pointer" }}
                    onClick={() => toggleFolder(f.id)}
                    onDoubleClick={() => canManage && setRenamingId(f.id)}
                    draggable={canManage}
                    onDragStart={(e) => startFolderDrag(e, f)}
                    onDragEnd={endDrag}
                    aria-expanded={open}
                    title={canManage ? `${f.name} — drag projects or folders here; double-click to rename` : f.name}
                  >
                    <ChevronRight size={12} style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : "none", transition: "transform .12s" }} />
                    {open ? <FolderOpen size={13} style={{ flexShrink: 0 }} /> : <Folder size={13} style={{ flexShrink: 0 }} />}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
                    <span className="tfh-mono" style={{ marginLeft: "auto", fontSize: 10.5, color: "var(--text-faint)" }}>{countIn(f.id)}</span>
                  </button>
                )}
                {canManage && renamingId !== f.id && (
                  <div className="tfh-project-actions" style={{ display: "flex", gap: 1, flexShrink: 0 }}>
                    <button className="tfh-btn tfh-btn-ghost" style={{ padding: 4 }} title="New folder inside" aria-label={`New folder inside ${f.name}`}
                      onClick={(e) => { e.stopPropagation(); setCreatingIn(f.id); if (!open) toggleFolder(f.id); }}>
                      <FolderPlus size={11} color="var(--text-faint)" />
                    </button>
                    <button className="tfh-btn tfh-btn-ghost" style={{ padding: 4 }} title="Rename" aria-label={`Rename ${f.name}`}
                      onClick={(e) => { e.stopPropagation(); setRenamingId(f.id); }}>
                      <Pencil size={11} color="var(--text-faint)" />
                    </button>
                    <button className="tfh-btn tfh-btn-ghost" style={{ padding: 4, color: armedDelete === f.id ? "var(--pri-high)" : undefined }}
                      title={armedDelete === f.id ? "Click again to delete — its projects move up a level, nothing is lost" : "Delete folder"}
                      aria-label={`Delete folder ${f.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (armedDelete !== f.id) { setArmedDelete(f.id); return; }
                        setArmedDelete(null);
                        organise(async () => {
                          await api.deleteProjectFolder(workspaceId, f.id);
                          flash(`Folder “${f.name}” deleted — its projects moved up a level`, null);
                        }, "Couldn't delete the folder.");
                      }}>
                      {armedDelete === f.id ? <span style={{ fontSize: 10.5, fontWeight: 600 }}>Delete?</span> : <Trash2 size={11} color="var(--text-faint)" />}
                    </button>
                  </div>
                )}
              </div>
              {/* Indent guide, as in VS Code's explorer. */}
              {open && <div className="pmy-tree-children">{renderLevel(f.id, depth + 1)}</div>}
            </React.Fragment>
          );
        })}
        {here.map((p) => (
          <div key={p.id}>{rowFor(p, "active")}</div>
        ))}
        {parentId && subFolders.length === 0 && here.length === 0 && creatingIn !== parentId && (
          <div style={{ fontSize: 11, color: "var(--text-faint)", padding: "3px 0 3px 12px" }}>
            {canManage ? "Empty — drag projects here" : "Empty"}
          </div>
        )}
      </>
    );
  };

  const draggingActive = drag?.from === "active";
  const draggingCompleted = drag?.from === "completed";
  const showFolder = allCompleted.length > 0 || canManage || projects.some(canCompleteProject);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <div className="pmy-section-label">Projects</div>
      {/* New project sits ABOVE the list and is visible whether or not the
          list is expanded. Open to every member. */}
      <div style={{ padding: "0 4px 6px" }}>
        <NewProjectButton onCreateProject={onCreateProject} />
      </div>

      {/* Search: only worth the room once there are enough projects to lose one in. */}
      {allActive.length + allCompleted.length >= 8 && (
        <div className="tfh-project-search">
          <Search size={12} color="var(--text-faint)" />
          <input
            ref={searchRef}
            className="tfh-project-search-input"
            value={query}
            placeholder="Search projects…"
            aria-label="Search projects"
            onChange={(e) => {
              setQuery(e.target.value);
              // Typing into a collapsed list would show nothing at all.
              if (e.target.value.trim()) setExpandedPersisted(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); setQuery(""); searchRef.current?.blur(); }
            }}
          />
          {searching && (
            <button
              type="button"
              onClick={() => { setQuery(""); searchRef.current?.focus(); }}
              className="tfh-project-search-clear"
              aria-label="Clear the project search"
              title="Clear"
            >
              <X size={11} />
            </button>
          )}
        </div>
      )}

      <div
        style={{ display: "flex", alignItems: "center", gap: 2, borderRadius: 9 }}
        className={hot === "all" ? "tfh-drop-target hot" : draggingCompleted ? "tfh-drop-target" : ""}
        {...dropTarget("all")}
      >
        <button
          onClick={() => { onSelectProject("all"); setExpandedPersisted(true); }}
          className={`tfh-nav-item ${activeFilter === "all" ? "active" : ""}`}
          style={{ fontSize: 12.5, padding: "7px 10px", flex: 1, minWidth: 0 }}
        >
          <FolderKanban size={13} /> {draggingCompleted ? "Drop here to reopen" : (drag?.from === "active" || drag?.from === "folder") && canManage ? "Drop here for top level" : "All projects"}
          {allActive.length > 0 && !draggingCompleted && (
            <span className="tfh-mono" style={{ marginLeft: "auto", fontSize: 10.5, color: "var(--text-faint)" }}>
              {searching ? `${active.length}/${allActive.length}` : allActive.length}
            </span>
          )}
        </button>
        {canManage && (
          <button
            onClick={() => { setExpandedPersisted(true); setCreatingIn(null); }}
            className="tfh-btn tfh-btn-ghost"
            style={{ padding: 5, flexShrink: 0 }}
            aria-label="New folder" title="New folder"
          >
            <FolderPlus size={13} color="var(--text-faint)" />
          </button>
        )}
        <button
          onClick={() => setExpandedPersisted((e) => !e)}
          className="tfh-btn tfh-btn-ghost"
          style={{ padding: 5, flexShrink: 0 }}
          aria-label={expanded ? "Hide the project list" : "Show the project list"}
          aria-expanded={expanded}
          title={expanded ? "Hide the project list" : "Show the project list"}
        >
          {expanded ? <ChevronUp size={13} color="var(--text-faint)" /> : <ChevronDown size={13} color="var(--text-faint)" />}
        </button>
      </div>

      {showFolder && (
        <>
          <div
            className={`tfh-completed-folder ${hot === "completed" ? "tfh-drop-target hot" : draggingActive ? "tfh-drop-target" : ""}`}
            {...dropTarget("completed")}
          >
            <button
              onClick={() => setShowCompleted((s) => !s)}
              className="tfh-nav-item"
              style={{ fontSize: 12.5, padding: "7px 10px", flex: 1, minWidth: 0 }}
              aria-expanded={showCompleted}
              title={allCompleted.length ? (showCompleted ? "Hide completed projects" : "Show completed projects") : "Drag a finished project here"}
            >
              <FolderCheck size={13} color={hot === "completed" || draggingActive ? "var(--success)" : undefined} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {draggingActive ? "Drop here — project complete" : "Completed Projects"}
              </span>
              {!draggingActive && (
                <span className="tfh-mono" style={{ marginLeft: "auto", fontSize: 10.5, color: "var(--text-faint)" }}>
                  {searching ? `${completed.length}/${allCompleted.length}` : allCompleted.length}
                </span>
              )}
            </button>
          </div>
          {(showCompleted || (searching && completed.length > 0)) && (
            <div className="tfh-completed-list">
              {completed.map((p) => rowFor(p, "completed"))}
              {completed.length === 0 && (
                <div style={{ fontSize: 11, color: "var(--text-faint)", padding: "4px 10px" }}>
                  {searching ? "No completed project matches." : "Nothing here yet."}
                </div>
              )}
            </div>
          )}
          {allCompleted.length === 0 && draggingActive === false && canManage && expanded && allActive.length > 0 && (
            <div style={{ fontSize: 10.5, color: "var(--text-faint)", padding: "0 12px 4px", lineHeight: 1.45 }}>
              Finished a project? Drag it onto Completed Projects.
            </div>
          )}
        </>
      )}

      {notice && (
        <div className="tfh-sidebar-notice" role="status">
          <span style={{ flex: 1, minWidth: 0 }}>{notice.text}</span>
          {notice.undo && (
            <button type="button" className="tfh-btn tfh-btn-ghost" style={{ fontSize: 11, padding: "2px 7px", color: "var(--accent)" }} onClick={() => notice.undo()}>
              Undo
            </button>
          )}
        </div>
      )}

      {/* Searching shows a flat list of matches — a tree of mostly-empty
          folders would hide them. Otherwise, the explorer tree. */}
      {expanded && (searching ? orderedActive.map((p) => rowFor(p, "active")) : renderLevel(null, 0))}
      {/* A search that finds nothing says so. Silence reads as a broken list. */}
      {expanded && searching && active.length === 0 && completed.length === 0 && (
        <div style={{ fontSize: 11.5, color: "var(--text-faint)", padding: "8px 12px", lineHeight: 1.5 }}>
          No project matching “{query.trim()}”.
        </div>
      )}
    </div>
  );
};

export const CreateProjectScreen = ({ canManage, onCreate, workspaceName, logout }) => {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError("");
    try {
      await onCreate(name.trim(), description.trim(), deadline || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!canManage) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div className="tfh-card tfh-fade-in" style={{ width: "100%", maxWidth: 420, padding: 30, textAlign: "center" }}>
          <Logo size={44} />
          <div className="tfh-display" style={{ fontSize: 20, fontWeight: 600, margin: "16px 0 6px" }}>No projects yet</div>
          <div style={{ fontSize: 13, color: "var(--text-dim)", marginBottom: 20, lineHeight: 1.5 }}>
            <strong>{workspaceName}</strong> doesn't have any projects set up. Ask a project manager to create one — you'll see it here as soon as they do.
          </div>
          <button onClick={logout} className="tfh-btn tfh-btn-ghost" style={{ width: "100%", justifyContent: "center", fontSize: 12.5 }}>
            <LogOut size={13} /> Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div className="tfh-card tfh-fade-in" style={{ width: "100%", maxWidth: 440, padding: 30 }}>
        <Logo size={44} />
        <div style={{ height: 14 }} />
        <div className="tfh-display" style={{ fontSize: 22, fontWeight: 600, marginBottom: 6 }}>Create your first project</div>
        <div style={{ fontSize: 13, color: "var(--text-dim)", marginBottom: 22, lineHeight: 1.5 }}>
          Projects keep tasks segregated inside <strong>{workspaceName}</strong> — each one gets its own board, files, and history.
        </div>
        <form onSubmit={submit}>
          <label className="tfh-label" htmlFor="proj-name">Project name</label>
          <input id="proj-name" autoFocus className="tfh-input" placeholder="e.g. Website Relaunch" value={name} onChange={(e) => setName(e.target.value)} style={{ marginBottom: 14 }} />
          <label className="tfh-label" htmlFor="proj-desc">Description (optional)</label>
          <textarea id="proj-desc" className="tfh-input" rows={2} placeholder="What is this project about?" value={description} onChange={(e) => setDescription(e.target.value)} style={{ marginBottom: 14, resize: "vertical" }} />
          <label className="tfh-label" htmlFor="proj-deadline">Deadline <span style={{ textTransform: "none", fontWeight: 400 }}>(optional)</span></label>
          <DateField id="proj-deadline" value={deadline} onChange={setDeadline} style={{ marginBottom: 16 }} ariaLabel="Project deadline" />
          {error && <div style={{ fontSize: 12.5, color: "var(--pri-high)", marginBottom: 14 }}>{error}</div>}
          <button className="tfh-btn tfh-btn-accent" style={{ width: "100%", padding: "10px 14px" }} disabled={busy || !name.trim()}>
            {busy ? "Creating…" : "Create project"}
          </button>
        </form>
      </div>
    </div>
  );
};
