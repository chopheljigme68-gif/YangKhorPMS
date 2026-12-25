// Dashboard.
import { useEffect, useRef, useState } from "react";
import { CalendarRange, FolderKanban, Plus } from "lucide-react";
import { api } from "../../api.js";
import { canCreateProject } from "../../roles.js";
import { localDateStr } from "../../lib/dates.js";
import { isAssignedTo } from "../../lib/tasks.js";
import { AgendaOwnerContext } from "../../components/common.jsx";
import {
  ActivityDetailModal, AllTeamsCollabsPanel, buildPastItems, buildUpcomingItems, clampTeamPct, GroupedAgenda, mergeAgenda, MY_VIEWS,
  TEAM_COLUMN_DEFAULT_PCT, TEAM_COLUMN_PCT_KEY, TEAM_TABS, TeamMemberAgenda,
} from "./agenda.jsx";
import { StatisticsSection } from "./statistics.jsx";

export const DashboardView = ({ workspaceId, tasks, users, currentUser, onOpen, hasProject, onCreateProject, onAssignTask, projects }) => {
  const [newProjectName, setNewProjectName] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);
  const [myLogs, setMyLogs] = useState([]);
  const [teamLogs, setTeamLogs] = useState([]); // wide range: last 30 days through today
  const [logsLoading, setLogsLoading] = useState(true);
  const [teamTab, setTeamTab] = useState("today");
  const [teamPct, setTeamPct] = useState(() => {
    try {
      const stored = parseFloat(localStorage.getItem(TEAM_COLUMN_PCT_KEY));
      return Number.isFinite(stored) ? clampTeamPct(stored) : TEAM_COLUMN_DEFAULT_PCT;
    } catch { return TEAM_COLUMN_DEFAULT_PCT; }
  });
  const [columnResizing, setColumnResizing] = useState(false);
  const columnsRef = useRef(null);

  const setTeamPctPersisted = (next) => {
    const pct = clampTeamPct(next);
    setTeamPct(pct);
    try { localStorage.setItem(TEAM_COLUMN_PCT_KEY, String(pct)); } catch { /* private mode — in-memory only */ }
  };

  const pctFromEvent = (ev) => {
    const box = columnsRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return teamPct;
    return ((box.right - ev.clientX) / box.width) * 100;
  };

  const startColumnResize = (e) => {
    e.preventDefault();
    setColumnResizing(true);
    const onMove = (ev) => setTeamPct(clampTeamPct(pctFromEvent(ev)));
    const onUp = (ev) => {
      setColumnResizing(false);
      setTeamPctPersisted(pctFromEvent(ev));
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.classList.remove("tfh-resizing");
    };
    document.body.classList.add("tfh-resizing");
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  const [myView, setMyView] = useState("today");
  const [allTeamsDay, setAllTeamsDay] = useState(localDateStr());
  const [activityDetail, setActivityDetail] = useState(null);

  const memberOrderKey = `pmyangkhor.teamOrder.${workspaceId}`;
  const [memberOrder, setMemberOrder] = useState(() => {
    try { return JSON.parse(localStorage.getItem(memberOrderKey) || "[]"); } catch { return []; }
  });
  const [dragMemberId, setDragMemberId] = useState(null);

  useEffect(() => {
    try { setMemberOrder(JSON.parse(localStorage.getItem(`pmyangkhor.teamOrder.${workspaceId}`) || "[]")); } catch { setMemberOrder([]); }
  }, [workspaceId]);

  const persistMemberOrder = (ids) => {
    setMemberOrder(ids);
    try { localStorage.setItem(memberOrderKey, JSON.stringify(ids)); } catch { /* private mode — in-memory only */ }
  };
  const allTeamsOpen = teamTab === "all";

  useEffect(() => {
    let cancelled = false;
    setLogsLoading(true);
    const todayStr = localDateStr();
    const rangeStart = localDateStr(new Date(Date.now() - 30 * 86400000));
    Promise.all([api.getMyActivityLogs(workspaceId), api.getTeamActivityLogs(workspaceId, rangeStart, todayStr)])
      .then(([mine, team]) => {
        if (cancelled) return;
        setMyLogs(mine.logs);
        setTeamLogs(team.logs);
      })
      .finally(() => { if (!cancelled) setLogsLoading(false); });
    return () => { cancelled = true; };
  }, [workspaceId]);

  const submitNewProject = async (e) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    setCreatingProject(true);
    try {
      await onCreateProject(newProjectName.trim());
      setNewProjectName("");
    } finally {
      setCreatingProject(false);
    }
  };

  const todayStr = localDateStr();

  const myTasksToday = tasks.filter((t) => isAssignedTo(t, currentUser?.id) && t.due === todayStr);
  const myUpcoming = [...tasks]
    .filter((t) => isAssignedTo(t, currentUser?.id) && t.status !== "done" && t.due && t.due > todayStr)
    .sort((a, b) => new Date(a.due) - new Date(b.due));
  const myPending = [...tasks]
    .filter((t) => isAssignedTo(t, currentUser?.id) && t.status !== "done" && t.due && t.due < todayStr)
    .sort((a, b) => new Date(b.due) - new Date(a.due));
  const myTodayEntry = myLogs.find((l) => l.entryDate === todayStr);
  const myAgenda = mergeAgenda(myTasksToday, myTodayEntry, currentUser);

  const myComplete = [...tasks]
    .filter((t) => isAssignedTo(t, currentUser?.id) && t.status === "done" && t.due)
    .sort((a, b) => new Date(b.due) - new Date(a.due))
    .slice(0, 50);

  // Past activities: my completed tasks + my logged activity from before
  // today, newest first — the diary view.
  const myPastItems = buildPastItems(
    [...tasks].filter((t) => isAssignedTo(t, currentUser?.id) && t.status === "done" && t.due && t.due < todayStr).sort((a, b) => new Date(b.due) - new Date(a.due)).slice(0, 15),
    myLogs.filter((l) => l.entryDate < todayStr),
    currentUser
  ).slice(0, 20);

  const isManager = canCreateProject(currentUser?.role);

  // The top card's list follows whichever view is selected in its header.
  let myItems = [];
  let myEmptyText = "Nothing here.";
  if (myView === "past") {
    myItems = myPastItems;
    myEmptyText = "Nothing in the past 30 days.";
  } else if (myView === "complete") {
    myItems = buildUpcomingItems(myComplete, "var(--stage-done)");
    myEmptyText = "Nothing completed yet.";
  } else if (myView === "pending") {
    myItems = buildUpcomingItems(myPending);
    myEmptyText = "Nothing overdue — you're all caught up.";
  } else {
    myItems = myAgenda;
    myEmptyText = "Nothing scheduled or logged for today yet.";
  }
  const myViewTitle = MY_VIEWS.find((v) => v.id === myView)?.title || "My Collabs";

  const mineColumn = (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, flex: `1 1 ${100 - teamPct}%`, minWidth: 0 }}>
      <div className="tfh-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12.5, fontWeight: 700 }}>{myViewTitle}</span>
          <div style={{ display: "flex", gap: 3, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 9, padding: 3, flexWrap: "wrap" }}>
            {MY_VIEWS.map((v) => {
              const active = myView === v.id;
              // Overdue count rides on the Pending pill — the one number
              // worth seeing without switching to it.
              const badge = v.id === "pending" && myPending.length > 0 ? myPending.length : null;
              return (
                <button
                  key={v.id} onClick={() => setMyView(v.id)}
                  className="tfh-btn tfh-btn-ghost"
                  style={{ fontSize: 11, padding: "3px 9px", background: active ? "var(--accent-soft)" : "transparent", color: active ? "var(--accent)" : "var(--text-dim)" }}
                  aria-pressed={active}
                >
                  {v.label}
                  {badge && <span style={{ marginLeft: 4, fontSize: 10.5, fontWeight: 800, color: "var(--pri-high)" }}>{badge}</span>}
                </button>
              );
            })}
          </div>
        </div>
        {myItems.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--text-faint)", padding: "4px 8px" }}>{myEmptyText}</div>
        ) : (
          <div className="tfh-fade-in">
            <GroupedAgenda items={myItems} onOpen={onOpen} onOpenActivity={setActivityDetail} />
          </div>
        )}
      </div>

      <div className="tfh-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 700 }}>Upcoming Collabs</span>
          {myUpcoming.length > 0 && (
            <span className="tfh-chip" style={{ fontSize: 10, background: "var(--raised)", color: "var(--text-dim)" }}>{myUpcoming.length}</span>
          )}
        </div>
        {myUpcoming.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--text-faint)", padding: "4px 8px" }}>Nothing upcoming.</div>
        ) : (
          // Grouped, so a day with four activities shows its date once
          // rather than four times down the left edge.
          <div style={{ maxHeight: 360, overflowY: "auto" }}>
            <GroupedAgenda items={buildUpcomingItems(myUpcoming)} onOpen={onOpen} />
          </div>
        )}
      </div>

      <div className="tfh-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 700 }}>Pending Collabs</span>
          {myPending.length > 0 && <span className="tfh-chip" style={{ fontSize: 10, background: "var(--pri-high)", color: "#fff" }}>{myPending.length}</span>}
        </div>
        {myPending.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--text-faint)", padding: "4px 8px" }}>Nothing overdue — you're all caught up.</div>
        ) : (
          <GroupedAgenda items={buildUpcomingItems(myPending)} onOpen={onOpen} />
        )}
      </div>
    </div>
  );

  const teamMembers = users.filter((u) => u.id !== currentUser?.id && u.role !== "executive");
  const orderedTeam = [
    ...memberOrder.map((id) => teamMembers.find((u) => u.id === id)).filter(Boolean),
    ...teamMembers.filter((u) => !memberOrder.includes(u.id)),
  ];

  const teamColumn = (
    <div className="tfh-team-column" style={{ flex: `1 1 ${teamPct}%`, minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>Team Collabs</span>
        <div style={{ display: "flex", gap: 4, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 9, padding: 3, flexWrap: "wrap" }}>
          <button
            onClick={() => setTeamTab(allTeamsOpen ? "today" : "all")}
            className="tfh-btn tfh-btn-ghost"
            style={{ fontSize: 11.5, padding: "4px 10px", fontWeight: 600, background: allTeamsOpen ? "var(--accent)" : "transparent", color: allTeamsOpen ? "var(--accent-ink)" : "var(--text-dim)" }}
            title="Everything the whole team did on one day"
            aria-pressed={allTeamsOpen}
          >
            <CalendarRange size={12} /> All Teams Collabs Today
          </button>
          {TEAM_TABS.map((t) => (
            <button
              key={t.id} onClick={() => setTeamTab(t.id)}
              className="tfh-btn tfh-btn-ghost"
              style={{ fontSize: 11.5, padding: "4px 10px", background: teamTab === t.id ? "var(--accent-soft)" : "transparent", color: teamTab === t.id ? "var(--accent)" : "var(--text-dim)" }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {allTeamsOpen && (
        <AllTeamsCollabsPanel
          workspaceId={workspaceId} day={allTeamsDay} setDay={setAllTeamsDay}
          tasks={tasks} users={users} currentUser={currentUser}
          onOpen={onOpen} onOpenActivity={setActivityDetail}
        />
      )}

      {!allTeamsOpen && orderedTeam.map((u) => {
        let items = [];
        let emptyText = "Nothing here.";
        if (teamTab === "today") {
          const theirTasksToday = tasks.filter((t) => isAssignedTo(t, u.id) && t.due === todayStr);
          const theirEntry = teamLogs.find((l) => l.userId === u.id && l.entryDate === todayStr);
          items = mergeAgenda(theirTasksToday, theirEntry, u);
          emptyText = "Nothing today.";
        } else if (teamTab === "upcoming") {
          const theirUpcoming = [...tasks]
            .filter((t) => isAssignedTo(t, u.id) && t.status !== "done" && t.due && t.due > todayStr)
            .sort((a, b) => new Date(a.due) - new Date(b.due));
          items = buildUpcomingItems(theirUpcoming);
          emptyText = "Nothing upcoming.";
        } else if (teamTab === "pending") {
          // Pending = this member's overdue-but-not-done tasks, most overdue
          // first. Shown here so a supervisor can see who's behind at a glance.
          const theirPending = [...tasks]
            .filter((t) => isAssignedTo(t, u.id) && t.status !== "done" && t.due && t.due < todayStr)
            .sort((a, b) => new Date(a.due) - new Date(b.due));
          items = buildUpcomingItems(theirPending);
          emptyText = "Nothing pending — all caught up.";
        } else {
          const theirPastTasks = tasks
            .filter((t) => isAssignedTo(t, u.id) && t.status === "done" && t.due && t.due < todayStr)
            .sort((a, b) => new Date(b.due) - new Date(a.due))
            .slice(0, 8);
          const theirPastLogs = teamLogs.filter((l) => l.userId === u.id && l.entryDate < todayStr);
          items = buildPastItems(theirPastTasks, theirPastLogs, u).slice(0, 10);
          emptyText = "Nothing in the past 30 days.";
        }
        if (items.length === 0 && logsLoading) return null; // avoid a flash of empty state while still loading
        return (
          <TeamMemberAgenda
            key={u.id} member={u} items={items} onOpen={onOpen} onOpenActivity={setActivityDetail}
            emptyText={emptyText} onAssignTask={onAssignTask}
            dragging={dragMemberId === u.id}
            dragProps={{
              draggable: true,
              onDragStart: () => setDragMemberId(u.id),
              onDragOver: (e) => {
                e.preventDefault();
                if (!dragMemberId || dragMemberId === u.id) return;
                const base = orderedTeam.map((m) => m.id);
                const from = base.indexOf(dragMemberId);
                const to = base.indexOf(u.id);
                if (from === -1 || to === -1) return;
                const next = [...base];
                next.splice(from, 1);
                next.splice(to, 0, dragMemberId);
                persistMemberOrder(next);
              },
              onDragEnd: () => setDragMemberId(null),
              onDrop: (e) => { e.preventDefault(); setDragMemberId(null); },
            }}
          />
        );
      })}
      {!allTeamsOpen && !logsLoading && teamMembers.length === 0 && (
        <div className="tfh-card" style={{ padding: 18, textAlign: "center" }}>
          <div style={{ fontSize: 12, color: "var(--text-faint)" }}>No other team members yet.</div>
        </div>
      )}
    </div>
  );

  return (
    <AgendaOwnerContext.Provider value={currentUser?.id || null}>
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <div>
        <div className="tfh-display" style={{ fontSize: 22, fontWeight: 600, marginBottom: 2 }}>
          {(() => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; })()}{currentUser?.name ? `, ${currentUser.name.split(" ")[0]}` : ""}
        </div>
        <div style={{ fontSize: 13, color: "var(--text-dim)" }}>{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div>
      </div>

      <StatisticsSection tasks={tasks} users={users} projects={projects} currentUser={currentUser} />

      {!hasProject && (
        <div className="tfh-card" style={{ padding: 20, borderColor: "var(--accent)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
            <FolderKanban size={16} color="var(--accent)" />
            <span style={{ fontSize: 13.5, fontWeight: 700 }}>No project yet</span>
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text-dim)", marginBottom: isManager ? 14 : 0, lineHeight: 1.5 }}>
            {isManager
              ? "This workspace doesn't have a project yet — create one to start adding tasks. Everything below will fill in once you do."
              : "This workspace doesn't have a project yet. Check back once a project manager sets one up."}
          </div>
          {isManager && (
            <form onSubmit={submitNewProject} style={{ display: "flex", gap: 8, maxWidth: 380 }}>
              <input className="tfh-input" placeholder="Name your first project" value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} />
              <button className="tfh-btn tfh-btn-accent" disabled={creatingProject || !newProjectName.trim()} style={{ flexShrink: 0 }}>
                <Plus size={14} /> {creatingProject ? "Creating…" : "Create"}
              </button>
            </form>
          )}
        </div>
      )}

      <div className="tfh-dashboard-columns" ref={columnsRef}>
        {mineColumn}
        <div
          className={`tfh-column-resizer ${columnResizing ? "active" : ""}`}
          onMouseDown={startColumnResize}
          onDoubleClick={() => setTeamPctPersisted(TEAM_COLUMN_DEFAULT_PCT)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") { e.preventDefault(); setTeamPctPersisted(teamPct + 3); }
            if (e.key === "ArrowRight") { e.preventDefault(); setTeamPctPersisted(teamPct - 3); }
          }}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the Team Collabs column"
          tabIndex={0}
          title="Drag to resize · double-click to reset"
        />
        {teamColumn}
      </div>

      {activityDetail && (
        <ActivityDetailModal
          item={activityDetail}
          projects={projects}
          currentUserId={currentUser?.id}
          onClose={() => setActivityDetail(null)}
          onSetStatus={async (hit, next) => {
            const { log } = await api.setActivityBlockStatus(workspaceId, hit.entryDate, hit.blockIndex, next);
            const merge = (rows) => rows.map((l) => (l.id === log.id ? { ...l, content: log.content } : l));
            setMyLogs(merge);
            setTeamLogs(merge);
          }}
        />
      )}
    </div>
    </AgendaOwnerContext.Provider>
  );
};
