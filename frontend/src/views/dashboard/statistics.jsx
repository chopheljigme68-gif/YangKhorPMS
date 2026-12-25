// Dashboard statistics and charts.
import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Building2, Circle, CircleCheck, FolderKanban, TrendingUp } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../../api.js";
import { useAuth } from "../../context/AuthContext.jsx";
import { MULTI_WORKSPACE } from "../../features.js";
import { isPlanner } from "../../roles.js";
import { getSocket } from "../../socket.js";
import { localDateStr, shortDate } from "../../lib/dates.js";
import { isAssignedTo } from "../../lib/tasks.js";
import { Avatar, Spinner } from "../../components/common.jsx";

/* ------------------------------------------------------------------ */
/* Statistics (dashboard)                                               */
/* ------------------------------------------------------------------ */
export const SERIES = { done: "var(--chart-done)", open: "var(--chart-open)", overdue: "var(--chart-overdue)" };

export const isoAdd = (iso, days) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

const mondayOf = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay(); // 0 = Sunday
  return isoAdd(iso, -((dow + 6) % 7));
};

const doneDay = (t) => (t.completedAt ? localDateStr(new Date(t.completedAt)) : null);

const createdDay = (t) => (t.createdAt ? localDateStr(new Date(t.createdAt)) : null);

// Everything the tiles and charts need from a list of tasks, in one pass.
const summarise = (list, today) => {
  const weekEnd = isoAdd(today, 6);
  const monthStart = `${today.slice(0, 7)}-01`;
  const open = list.filter((t) => t.status !== "done");
  const overdue = open.filter((t) => t.due && t.due < today);
  const done = list.filter((t) => t.status === "done");
  const doneDated = done.filter((t) => t.due && doneDay(t));
  const onTime = doneDated.filter((t) => doneDay(t) <= t.due).length;
  return {
    total: list.length,
    open: open.length - overdue.length, overdue: overdue.length, done: done.length,
    dueThisWeek: open.filter((t) => t.due && t.due >= today && t.due <= weekEnd).length,
    doneThisMonth: done.filter((t) => (doneDay(t) || "") >= monthStart).length,
    onTimeRate: doneDated.length ? Math.round((onTime / doneDated.length) * 100) : null,
  };
};

const weeklySeries = (list, today, weeks) => {
  const first = isoAdd(mondayOf(today), -7 * (weeks - 1));
  const rows = Array.from({ length: weeks }, (_, i) => {
    const wk = isoAdd(first, 7 * i);
    return { week: wk, label: shortDate(wk), created: 0, completed: 0 };
  });
  const idx = (day) => (day && day >= first ? Math.floor((Date.parse(day) - Date.parse(first)) / (7 * 864e5)) : -1);
  for (const t of list) {
    const c = idx(createdDay(t)); if (c >= 0 && c < weeks) rows[c].created += 1;
    if (t.status === "done") { const d = idx(doneDay(t)); if (d >= 0 && d < weeks) rows[d].completed += 1; }
  }
  return rows;
};

export const StatTile = ({ label, value, sub, tone, icon: Icon, money = false }) => (
  <div className="pmy-stat">
    <div className="pmy-stat-label">{Icon && <Icon size={13} />}{label}</div>
    <div className={`pmy-stat-value ${money ? "money" : ""}`} style={tone ? { color: tone } : undefined}>{value}</div>
    {sub && <div className="pmy-stat-sub">{sub}</div>}
  </div>
);

export const ChartCard = ({ title, sub, children, legend }) => (
  <div className="pmy-chart-card">
    <div className="pmy-chart-title">{title}</div>
    {sub && <div className="pmy-chart-sub">{sub}</div>}
    {legend && (
      <div className="pmy-legend">
        {legend.map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>)}
      </div>
    )}
    {children}
  </div>
);

export const tooltipProps = {
  contentStyle: { background: "var(--chart-tooltip-bg)", border: "1px solid var(--line)", borderRadius: 6, fontSize: 12, color: "var(--text)" },
  labelStyle: { color: "var(--text-dim)", marginBottom: 2 },
  cursor: { fill: "var(--raised)", opacity: 0.6 },
};

export const axisProps = { tick: { fill: "var(--chart-tick)", fontSize: 11 }, axisLine: { stroke: "var(--chart-grid)" }, tickLine: false };

// Done / open / overdue as one segmented bar with a labelled legend.
const StatusBar = ({ done, open, overdue }) => {
  const total = done + open + overdue;
  if (!total) return <div className="pmy-muted-line">Nothing assigned yet.</div>;
  const seg = (n, color, name) => n > 0 && (
    <span title={`${name}: ${n}`} style={{ width: `${(n / total) * 100}%`, background: color, display: "block", height: "100%" }} />
  );
  return (
    <>
      <div style={{ display: "flex", gap: 2, height: 10, borderRadius: 4, overflow: "hidden", background: "var(--raised)" }}>
        {seg(done, SERIES.done, "Done")}{seg(open, SERIES.open, "Open")}{seg(overdue, SERIES.overdue, "Overdue")}
      </div>
      <div className="pmy-legend" style={{ marginTop: 10, marginBottom: 0 }}>
        <span><i style={{ background: SERIES.done }} />Done <b style={{ color: "var(--text)" }}>{done}</b></span>
        <span><i style={{ background: SERIES.open }} />Open <b style={{ color: "var(--text)" }}>{open}</b></span>
        <span><i style={{ background: SERIES.overdue }} />Overdue <b style={{ color: "var(--text)" }}>{overdue}</b></span>
      </div>
    </>
  );
};

const CreatedVsCompleted = ({ rows }) => (
  <ResponsiveContainer width="100%" height={200}>
    <LineChart data={rows} margin={{ top: 6, right: 12, left: -18, bottom: 0 }}>
      <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
      <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={18} />
      <YAxis allowDecimals={false} {...axisProps} axisLine={false} />
      <Tooltip {...tooltipProps} cursor={{ stroke: "var(--text-faint)", strokeDasharray: "3 3" }} labelFormatter={(l) => `Week of ${l}`} />
      <Line type="linear" dataKey="created" name="Created" stroke={SERIES.open} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
      <Line type="linear" dataKey="completed" name="Completed" stroke={SERIES.done} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
    </LineChart>
  </ResponsiveContainer>
);

// Horizontal stacked bars, one row per person/workspace.
const StackedRows = ({ rows, keys, height }) => (
  <ResponsiveContainer width="100%" height={height || Math.max(120, rows.length * 34 + 30)}>
    <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barCategoryGap={8}>
      <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
      <XAxis type="number" allowDecimals={false} {...axisProps} />
      <YAxis type="category" dataKey="name" width={110} {...axisProps} axisLine={false} />
      <Tooltip {...tooltipProps} />
      {keys.map(([key, name, color], i) => (
        <Bar key={key} dataKey={key} name={name} stackId="s" fill={color} stroke="var(--panel)" strokeWidth={2}
          radius={i === keys.length - 1 ? [0, 4, 4, 0] : 0} maxBarSize={18} />
      ))}
    </BarChart>
  </ResponsiveContainer>
);

const MyStats = ({ tasks, me }) => {
  const today = localDateStr();
  const mine = useMemo(() => tasks.filter((t) => isAssignedTo(t, me.id)), [tasks, me.id]);
  const s = useMemo(() => summarise(mine, today), [mine, today]);
  const weekly = useMemo(() => weeklySeries(mine, today, 8), [mine, today]);
  const byProject = useMemo(() => {
    const m = new Map();
    for (const t of mine) if (t.status !== "done") {
      const k = t.projectName || "—";
      const r = m.get(k) || { name: k, open: 0, overdue: 0 };
      if (t.due && t.due < today) r.overdue += 1; else r.open += 1;
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => b.open + b.overdue - (a.open + a.overdue)).slice(0, 6);
  }, [mine, today]);
  // One scale for every row, so a project with 2 open tasks draws twice as
  // long as one with 1.
  const maxOpen = Math.max(1, ...byProject.map((r) => r.open + r.overdue));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="pmy-stat-grid">
        <StatTile label="Open" value={s.open + s.overdue} sub={`${s.dueThisWeek} due in the next 7 days`} icon={Circle} />
        <StatTile label="Overdue" value={s.overdue} tone={s.overdue ? "var(--pri-high)" : undefined} sub={s.overdue ? "past their due date" : "nothing late"} icon={AlertCircle} />
        <StatTile label="Completed this month" value={s.doneThisMonth} sub={`${s.done} completed in total`} icon={CircleCheck} />
        <StatTile label="On time" value={s.onTimeRate == null ? "—" : `${s.onTimeRate}%`} sub="of completed tasks with a due date" icon={TrendingUp} />
      </div>
      <div className="pmy-stats-2col">
        <ChartCard title="Completed per week" sub="Last 8 weeks">
          <ResponsiveContainer width="100%" height={190}>
            <BarChart data={weekly} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="label" {...axisProps} />
              <YAxis allowDecimals={false} {...axisProps} axisLine={false} />
              <Tooltip {...tooltipProps} labelFormatter={(l) => `Week of ${l}`} />
              <Bar dataKey="completed" name="Completed" fill={SERIES.done} radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="My tasks by status" sub={`${s.total} tasks assigned to you`}>
          <StatusBar done={s.done} open={s.open} overdue={s.overdue} />
          <div style={{ marginTop: 16 }}>
            <div className="pmy-chart-sub" style={{ marginBottom: 6 }}>Open work by project</div>
            {byProject.length === 0 && <div className="pmy-muted-line">No open tasks.</div>}
            {byProject.map((r) => (
              <div key={r.name} className="pmy-hrow">
                <span className="pmy-ellipsis" style={{ width: 130 }} title={r.name}>{r.name}</span>
                <span className="pmy-hbar" style={{ background: "transparent" }}>
                  <span style={{ width: `${(r.open / maxOpen) * 100}%`, background: SERIES.open, borderRadius: 3 }} title={`Open: ${r.open}`} />
                  <span style={{ width: `${(r.overdue / maxOpen) * 100}%`, background: SERIES.overdue, borderRadius: 3 }} title={`Overdue: ${r.overdue}`} />
                </span>
                <span className="pmy-count" style={{ width: 54, textAlign: "right" }}>{r.open + r.overdue}{r.overdue ? ` · ${r.overdue} late` : ""}</span>
              </div>
            ))}
          </div>
        </ChartCard>
      </div>
    </div>
  );
};

const WorkspaceStats = ({ tasks, users, projects }) => {
  const today = localDateStr();
  const s = useMemo(() => summarise(tasks, today), [tasks, today]);
  const weekly = useMemo(() => weeklySeries(tasks, today, 12), [tasks, today]);
  const people = useMemo(() => users.map((u) => {
    const theirs = tasks.filter((t) => isAssignedTo(t, u.id) && t.status !== "done");
    const overdue = theirs.filter((t) => t.due && t.due < today).length;
    return { name: u.name, open: theirs.length - overdue, overdue };
  }).filter((r) => r.open + r.overdue > 0).sort((a, b) => b.open + b.overdue - (a.open + a.overdue)).slice(0, 10), [tasks, users, today]);
  const activeProjects = projects.filter((p) => !p.completedAt && p.name !== "General");
  const progress = activeProjects.map((p) => {
    const list = tasks.filter((t) => t.projectId === p.id);
    const done = list.filter((t) => t.status === "done").length;
    const late = list.filter((t) => t.status !== "done" && t.due && t.due < today).length;
    return { id: p.id, name: p.name, key: p.identifier, total: list.length, done, late, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
  }).sort((a, b) => b.late - a.late || a.pct - b.pct);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="pmy-stat-grid">
        <StatTile label="Open tasks" value={s.open + s.overdue} sub={`${s.dueThisWeek} due in the next 7 days`} icon={Circle} />
        <StatTile label="Overdue" value={s.overdue} tone={s.overdue ? "var(--pri-high)" : undefined} sub="across the workspace" icon={AlertCircle} />
        <StatTile label="Completed this month" value={s.doneThisMonth} sub={s.onTimeRate == null ? "" : `${s.onTimeRate}% on time overall`} icon={CircleCheck} />
        <StatTile label="Active projects" value={activeProjects.length} sub={`${users.length} people`} icon={FolderKanban} />
      </div>
      <div className="pmy-stats-2col">
        <ChartCard title="Workload by person" sub="Open tasks, including overdue" legend={[["Open", SERIES.open], ["Overdue", SERIES.overdue]]}>
          {people.length ? <StackedRows rows={people} keys={[["open", "Open", SERIES.open], ["overdue", "Overdue", SERIES.overdue]]} /> : <div className="pmy-muted-line">No open work.</div>}
        </ChartCard>
        <ChartCard title="Created vs completed" sub="Tasks per week, last 12 weeks" legend={[["Created", SERIES.open], ["Completed", SERIES.done]]}>
          <CreatedVsCompleted rows={weekly} />
        </ChartCard>
      </div>
      <ChartCard title="Project progress" sub="Share of each project's tasks completed — most at risk first">
        {progress.length === 0 && <div className="pmy-muted-line">No active projects.</div>}
        {progress.map((p) => (
          <div key={p.id} className="pmy-hrow">
            <span className="pmy-project-badge" style={{ minWidth: 38 }}>{p.key}</span>
            <span className="pmy-ellipsis" style={{ width: 170 }} title={p.name}>{p.name}</span>
            <span className="pmy-hbar" title={`${p.done} of ${p.total} done`}>
              <span style={{ flex: p.done, background: SERIES.done }} />
              <span style={{ flex: Math.max(p.total - p.done, 0), background: "var(--raised)" }} />
            </span>
            <span className="pmy-count" style={{ width: 120, textAlign: "right" }}>
              {p.pct}% · {p.done}/{p.total}{p.late ? <b style={{ color: "var(--pri-high)" }}> · {p.late} late</b> : null}
            </span>
          </div>
        ))}
      </ChartCard>
    </div>
  );
};

const PlatformStats = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    const load = () => api.superAdminStats().then((d) => { if (alive) setData(d); }).catch((e) => alive && setError(e.message || "Couldn't load"));
    load();
    const socket = getSocket();
    socket?.on("task:changed", load);
    return () => { alive = false; socket?.off("task:changed", load); };
  }, []);
  if (error) return <div className="pmy-muted-line" style={{ color: "var(--pri-high)" }}>{error}</div>;
  if (!data) return <div style={{ padding: 20 }}><Spinner /></div>;
  const t = data.totals;
  const weekly = data.weekly.map((w) => ({ ...w, label: shortDate(w.week) }));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="pmy-stat-grid">
        <StatTile label="Workspaces" value={t.workspaces} sub={`${t.users} user accounts`} icon={Building2} />
        <StatTile label="Active projects" value={t.activeProjects} sub={`${t.completedProjects} completed`} icon={FolderKanban} />
        <StatTile label="Open tasks" value={t.openTasks} sub={`${t.subTasks} sub-tasks in total`} icon={Circle} />
        <StatTile label="Overdue" value={t.overdueTasks} tone={t.overdueTasks ? "var(--pri-high)" : undefined} sub="across every workspace" icon={AlertCircle} />
        <StatTile label="Completed this month" value={t.doneThisMonth} sub={`${t.doneTasks} completed in total`} icon={CircleCheck} />
      </div>
      <div className="pmy-stats-2col">
        <ChartCard title="Tasks by workspace" legend={[["Done", SERIES.done], ["Open", SERIES.open], ["Overdue", SERIES.overdue]]}>
          <StackedRows rows={data.workspaces} keys={[["done", "Done", SERIES.done], ["open", "Open", SERIES.open], ["overdue", "Overdue", SERIES.overdue]]} />
        </ChartCard>
        <ChartCard title="Created vs completed" sub="All workspaces, last 12 weeks" legend={[["Created", SERIES.open], ["Completed", SERIES.done]]}>
          <CreatedVsCompleted rows={weekly} />
        </ChartCard>
      </div>
      <ChartCard title="Busiest people" sub="Most open tasks across all workspaces">
        {data.busiest.length === 0 && <div className="pmy-muted-line">No open work anywhere.</div>}
        <table className="pmy-table">
          <thead><tr><th>Person</th><th style={{ textAlign: "right" }}>Open</th><th style={{ textAlign: "right" }}>Overdue</th></tr></thead>
          <tbody>
            {data.busiest.map((p) => (
              <tr key={p.id}>
                <td><span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Avatar member={p} size={20} />{p.name}</span></td>
                <td style={{ textAlign: "right" }}>{p.open}</td>
                <td style={{ textAlign: "right", color: p.overdue ? "var(--pri-high)" : undefined }}>{p.overdue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ChartCard>
    </div>
  );
};

export const StatisticsSection = ({ tasks, users, projects, currentUser }) => {
  const { user } = useAuth();
  const tabs = [
    { id: "me", label: "My work" },
    ...(currentUser && isPlanner(currentUser.role) ? [{ id: "workspace", label: "Workspace" }] : []),
    // Across workspaces — only meaningful when there's more than one.
    ...(MULTI_WORKSPACE && user?.isPlatformAdmin ? [{ id: "platform", label: "Platform" }] : []),
  ];
  // Opens on the widest view the person has; remembered per browser.
  const [tab, setTabState] = useState(() => {
    try { const v = localStorage.getItem("pmyangkhor.stats.tab"); if (v) return v; } catch { /* ignore */ }
    return tabs[tabs.length - 1].id;
  });
  const active = tabs.some((t) => t.id === tab) ? tab : tabs[tabs.length - 1].id;
  const setTab = (v) => { setTabState(v); try { localStorage.setItem("pmyangkhor.stats.tab", v); } catch { /* ignore */ } };
  if (!currentUser) return null;
  return (
    <section className="pmy-stats">
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Statistics</span>
        {tabs.length > 1 && (
          <div className="pmy-seg" role="tablist" aria-label="Statistics scope">
            {tabs.map((t) => (
              <button key={t.id} role="tab" aria-selected={active === t.id} className={active === t.id ? "on" : ""} onClick={() => setTab(t.id)}>{t.label}</button>
            ))}
          </div>
        )}
      </div>
      {active === "me" && <MyStats tasks={tasks} me={currentUser} />}
      {active === "workspace" && <WorkspaceStats tasks={tasks} users={users} projects={projects || []} />}
      {active === "platform" && <PlatformStats />}
    </section>
  );
};
