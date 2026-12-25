// Search across tasks and activity logs.
import { useEffect, useMemo, useRef, useState } from "react";
import { NotebookPen, Search, X } from "lucide-react";
import { api } from "../api.js";
import { localDateStr, shiftDateStr, shortDate } from "../lib/dates.js";
import { Avatar } from "./common.jsx";

/* ------------------------------------------------------------------ */
/* Flow meter                                                           */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Notification bell                                                    */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Global search                                                        */
/* ------------------------------------------------------------------ */
const SEARCH_LIMIT = 40;

const SEARCH_LOOKBACK_DAYS = 90;

const scoreMatch = (title, description, q) => {
  const t = (title || "").toLowerCase();
  const d = (description || "").toLowerCase();
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  const words = t.split(/\s+/);
  if (words.some((w) => w.startsWith(q))) return 2;
  if (t.includes(q)) return 3;
  if (d.includes(q)) return 4;
  return -1;
};

export const GlobalSearch = ({ workspaceId, tasks, users, currentUserId, onOpenTask, onOpenActivityDay }) => {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState(null); // null = not fetched yet
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const ref = useRef(null);
  const inputRef = useRef(null);

  // Fetch the activity-log side once, the first time someone actually
  // searches — not on mount, since most sessions never use search.
  useEffect(() => {
    if (!query.trim() || logs !== null || loadingLogs) return;
    setLoadingLogs(true);
    const to = localDateStr();
    const from = shiftDateStr(to, -SEARCH_LOOKBACK_DAYS);
    api.getTeamActivityLogs(workspaceId, from, to)
      .then((r) => setLogs(r.logs))
      .catch(() => setLogs([]))
      .finally(() => setLoadingLogs(false));
  }, [query, logs, loadingLogs, workspaceId]);

  useEffect(() => {
    const onClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  // Ctrl/Cmd+K focuses search from anywhere — the shortcut people already
  // expect, and the reason the box can stay compact in the bar.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];

    const taskHits = tasks
      .map((t) => ({ t, score: scoreMatch(t.title, t.description, q) }))
      .filter((r) => r.score >= 0)
      .map((r) => ({
        kind: "task",
        score: r.score,
        // Undated tasks sort last within a score band rather than crashing
        // the comparator.
        date: r.t.due || "",
        task: r.t,
        title: r.t.title,
        assignee: users.find((u) => u.id === r.t.assigneeId),
      }));

    const activityHits = (logs || []).flatMap((log) =>
      (log.content || [])
        .filter((b) => b.type === "text" && b.text?.trim())
        .map((block, blockIndex) => ({ block, blockIndex }))
        .map(({ block, blockIndex }) => ({ block, blockIndex, score: scoreMatch(block.text, block.notes, q) }))
        .filter((r) => r.score >= 0)
        .map((r) => ({
          kind: "activity",
          score: r.score,
          date: log.entryDate,
          title: r.block.text,
          block: r.block,
          entryDate: log.entryDate,
          logId: log.id,
          author: users.find((u) => u.id === log.userId) || { name: log.userName, color: log.userColor, initials: log.userInitials },
        }))
    );

    return [...taskHits, ...activityHits]
      .sort((a, b) => a.score - b.score || b.date.localeCompare(a.date))
      .slice(0, SEARCH_LIMIT);
  }, [query, tasks, users, logs]);

  useEffect(() => { setHighlight(0); }, [query]);

  const choose = (r) => {
    setOpen(false);
    setQuery("");
    if (r.kind === "task") onOpenTask(r.task);
    else onOpenActivityDay(r);
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") { setOpen(false); inputRef.current?.blur(); return; }
    if (!results.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => (h + 1) % results.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => (h - 1 + results.length) % results.length); }
    else if (e.key === "Enter") { e.preventDefault(); choose(results[highlight]); }
  };

  const q = query.trim();
  const showPanel = open && q.length > 0;

  return (
    <div style={{ position: "relative", flex: "1 1 260px", maxWidth: 340, minWidth: 0 }} ref={ref}>
      <div className="tfh-search-wrap">
        <Search size={14} color="var(--text-faint)" style={{ flexShrink: 0 }} />
        <input
          ref={inputRef}
          className="tfh-search-input"
          placeholder="Search activities…"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          aria-label="Search activities"
        />
        {query ? (
          <button className="tfh-btn tfh-btn-ghost" style={{ padding: 3 }} onClick={() => { setQuery(""); inputRef.current?.focus(); }} aria-label="Clear search">
            <X size={12} />
          </button>
        ) : (
          <span className="tfh-mono tfh-hide-mobile" style={{ fontSize: 10, color: "var(--text-faint)", flexShrink: 0 }}>⌘K</span>
        )}
      </div>

      {showPanel && (
        <div className="tfh-card tfh-fade-in" style={{ position: "absolute", right: 0, left: 0, top: 42, zIndex: 40, padding: 6, maxHeight: 420, overflowY: "auto", minWidth: 300 }}>
          {q.length < 2 ? (
            <div style={{ fontSize: 12, color: "var(--text-faint)", padding: "10px 10px" }}>Keep typing…</div>
          ) : results.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--text-faint)", padding: "10px 10px" }}>
              {loadingLogs ? "Searching…" : `Nothing matches "${q}".`}
            </div>
          ) : (
            <>
              <div style={{ fontSize: 10.5, color: "var(--text-faint)", padding: "4px 10px 6px", textTransform: "uppercase", letterSpacing: 0.05, fontWeight: 700 }}>
                {results.length} match{results.length === 1 ? "" : "es"}{loadingLogs ? " · still loading logged activity" : ""}
              </div>
              {results.map((r, i) => (
                <button
                  key={`${r.kind}-${r.task?.id || r.logId}-${i}`}
                  onClick={() => choose(r)}
                  onMouseEnter={() => setHighlight(i)}
                  className="tfh-search-result"
                  style={{ background: i === highlight ? "var(--raised)" : "transparent" }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                    {r.kind === "task"
                      ? <span style={{ width: 7, height: 7, borderRadius: 999, background: r.task.status === "done" ? "var(--stage-done)" : "var(--stage-progress)", flexShrink: 0 }} />
                      : <NotebookPen size={12} color="var(--accent)" style={{ flexShrink: 0 }} />}
                    <span style={{ fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.title}</span>
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
                    {r.kind === "task" && r.task.projectName && (
                      <span className="tfh-chip tfh-hide-mobile" style={{ fontSize: 9.5, background: "var(--raised)", color: "var(--text-faint)", maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.task.projectName}</span>
                    )}
                    {r.date && <span className="tfh-mono" style={{ fontSize: 10.5, color: "var(--date-scheduled)" }}>{shortDate(r.date)}</span>}
                    {r.kind === "task" && r.assignee && <Avatar member={r.assignee} size={18} />}
                    {r.kind === "activity" && r.author && <Avatar member={r.author} size={18} />}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
};
