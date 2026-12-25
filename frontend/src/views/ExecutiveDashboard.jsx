// CEO/CTO portfolio dashboard.
import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle, AlertTriangle, Briefcase, CircleCheck, Clock, FileText, FolderKanban, Milestone,
  Wallet, X,
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip,
  XAxis, YAxis,
} from "recharts";
import { api } from "../api.js";
import { getSocket } from "../socket.js";
import { HEALTH, PROJECT_TYPES } from "../lib/constants.js";
import { isoToDisplay, MONTH_NAMES } from "../lib/dates.js";
import { fmtCompact, fmtMoney, sum } from "../lib/money.js";
import { DateField } from "../components/DateField.jsx";
import { Spinner } from "../components/common.jsx";
import { HealthPill, PaymentStatus } from "../components/PaymentStatus.jsx";
import { StateIcon } from "../components/task/TaskCard.jsx";
import { axisProps, ChartCard, isoAdd, SERIES, StatTile, tooltipProps } from "./dashboard/statistics.jsx";
import { daysFromToday, relativeDay } from "./milestones/parts.jsx";
import { DeliveryLifecycle, TenderPipeline } from "./executive/PipelineSections.jsx";

/* ------------------------------------------------------------------ */
/* Executive dashboard — CEO/CTO landing page (BRD section 5)           */
/* ------------------------------------------------------------------ */
const PROJECT_STATUS_META = {
  active: { label: "Active", color: "var(--chart-open)" },
  completed: { label: "Completed", color: "var(--chart-done)" },
  on_hold: { label: "On hold", color: "var(--chart-risk)" },
  cancelled: { label: "Cancelled", color: "var(--chart-muted)" },
};

const HEALTH_CHART = { on_track: "var(--chart-done)", at_risk: "var(--chart-risk)", off_track: "var(--chart-overdue)", not_assessed: "var(--chart-muted)" };

const Donut = ({ rows, total, caption }) => {
  const shown = rows.filter((r) => r.value > 0);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
      <div style={{ width: 150, height: 150, position: "relative", flexShrink: 0 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={shown.length ? shown : [{ name: "None", value: 1, color: "var(--raised)" }]} dataKey="value" nameKey="name" innerRadius={48} outerRadius={70} stroke="var(--panel)" strokeWidth={2} isAnimationActive={false}>
              {(shown.length ? shown : [{ name: "None", color: "var(--raised)" }]).map((r) => <Cell key={r.name} fill={r.color} />)}
            </Pie>
            {shown.length > 0 && <Tooltip {...tooltipProps} />}
          </PieChart>
        </ResponsiveContainer>
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
          <span style={{ fontSize: 22, fontWeight: 700 }}>{total}</span>
          <span style={{ fontSize: 11, color: "var(--text-faint)" }}>{caption}</span>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
        {rows.map((r) => (
          <span key={r.name} style={{ display: "flex", alignItems: "center", gap: 7, color: "var(--text-dim)" }}>
            <i style={{ width: 9, height: 9, borderRadius: 2, background: r.color, display: "inline-block" }} />
            {r.name} <b style={{ color: "var(--text)" }}>{r.value}</b>
          </span>
        ))}
      </div>
    </div>
  );
};

const monthKey = (iso) => iso.slice(0, 7);

const monthLabel = (key) => { const [y, m] = key.split("-").map(Number); return `${MONTH_NAMES[m - 1]} ${String(y).slice(2)}`; };

const monthsBetween = (from, to) => {
  const out = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 36) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
};

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);

export const ExecutiveDashboard = ({ workspaceId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let timer;
    const load = () => api.getExecutiveSummary(workspaceId)
      .then((d) => { if (alive) { setData(d); setError(""); } })
      .catch((e) => alive && setError(e.message || "Couldn't load the dashboard"));
    load();
    // Several changes often land together (a save, its sub-tasks, a receipt).
    const soon = () => { clearTimeout(timer); timer = setTimeout(load, 600); };
    const socket = getSocket();
    const events = ["payments:changed", "projects:changed", "task:changed"];
    events.forEach((ev) => socket?.on(ev, soon));
    return () => { alive = false; clearTimeout(timer); events.forEach((ev) => socket?.off(ev, soon)); };
  }, [workspaceId]);
  if (error) return <div className="tfh-card" style={{ padding: 20, color: "var(--pri-high)", fontSize: 13 }}>{error}</div>;
  if (!data) return <div style={{ padding: 30, display: "flex", justifyContent: "center" }}><Spinner /></div>;
  return (
    <>
      <ExecutiveBody data={data} />
      <TenderPipeline workspaceId={workspaceId} />
      <DeliveryLifecycle workspaceId={workspaceId} />
    </>
  );
};

const ExecutiveBody = ({ data }) => {
  const today = data.today;
  const yearAgo = `${monthKey(isoAdd(today, -330))}-01`;
  const [f, setF] = useState({ project: "all", client: "all", pm: "all", type: "all", status: "all", health: "all", currency: "BTN", from: yearAgo, to: today });
  const [openId, setOpenId] = useState(null);
  const setFilter = (k) => (e) => setF((prev) => ({ ...prev, [k]: e.target.value }));

  const options = useMemo(() => ({
    clients: [...new Set(data.projects.map((p) => p.clientName || "Internal"))].sort(),
    pms: [...new Map(data.projects.filter((p) => p.pmId).map((p) => [p.pmId, p.pmName])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    currencies: [...new Set(data.projects.map((p) => p.currency || "BTN"))].sort(),
  }), [data]);

  const view = useMemo(() => {
    const live = (p) => p.status === "active" || p.status === "on_hold";
    const isDelayed = (p) => live(p) && ((p.deadline && p.deadline < today) || p.health === "off_track");
    const projects = data.projects.filter((p) =>
      (f.project === "all" || p.id === f.project) && (f.client === "all" || (p.clientName || "Internal") === f.client)
      && (f.pm === "all" || p.pmId === f.pm) && (f.type === "all" || p.projectType === f.type)
      && (f.status === "all" || p.status === f.status) && (f.health === "all" || p.health === f.health));
    const ids = new Set(projects.map((p) => p.id));
    const count = (pred) => projects.filter(pred).length;
    const kpi = {
      total: projects.length, active: count((p) => p.status === "active"), completed: count((p) => p.status === "completed"),
      onHold: count((p) => p.status === "on_hold"), cancelled: count((p) => p.status === "cancelled"),
      atRisk: count((p) => live(p) && (p.health === "at_risk" || p.health === "off_track")),
      overdue: count((p) => live(p) && p.deadline && p.deadline < today),
    };
    const statusRows = Object.entries(PROJECT_STATUS_META).map(([id, m]) => ({ name: m.label, value: count((p) => p.status === id), color: m.color }));
    const healthRows = Object.entries(HEALTH).map(([id, h]) => ({ name: h.label, value: count((p) => live(p) && p.health === id), color: HEALTH_CHART[id] }));
    const portfolio = projects.map((p) => ({
      ...p, delayed: isDelayed(p), pct: p.taskTotal ? Math.round((p.taskDone / p.taskTotal) * 100) : 0,
    })).sort((a, b) => Number(b.delayed) - Number(a.delayed) || a.pct - b.pct);

    // Finance: one currency at a time — totals across currencies mean nothing.
    const finProjects = projects.filter((p) => (p.currency || "BTN") === f.currency);
    const finIds = new Set(finProjects.map((p) => p.id));
    const payments = data.payments.filter((m) => finIds.has(m.projectId));
    const fin = finProjects.map((p) => {
      const ms = payments.filter((m) => m.projectId === p.id);
      const invoiced = sum(ms.filter((m) => m.invoicedOn).map((m) => m.amount));
      const received = sum(ms.map((m) => m.received));
      const contract = p.contractValue ?? sum(ms.map((m) => m.amount));
      return {
        id: p.id, name: p.name, contract, invoiced, received,
        invoicedUnpaid: Math.max(invoiced - received, 0), unbilled: Math.max(contract - invoiced, 0),
        overdue: sum(ms.filter((m) => m.overdue && m.invoicedOn).map((m) => m.amount - m.received)),
        pct: contract ? Math.round((received / contract) * 100) : 0,
      };
    }).filter((r) => r.contract > 0).sort((a, b) => b.contract - a.contract);
    const totals = {
      contract: sum(fin.map((r) => r.contract)), invoiced: sum(fin.map((r) => r.invoiced)), received: sum(fin.map((r) => r.received)),
      outstanding: sum(fin.map((r) => r.invoicedUnpaid)), overdue: sum(fin.map((r) => r.overdue)), unbilled: sum(fin.map((r) => r.unbilled)),
    };
    totals.collection = totals.contract ? Math.round((totals.received / totals.contract) * 100) : 0;

    // Collections trend in the reporting period.
    const inPeriod = (d) => d && d >= f.from && d <= f.to;
    const months = monthsBetween(f.from || yearAgo, f.to || today);
    const trend = months.map((k) => ({
      key: k, label: monthLabel(k),
      received: sum(data.receipts.filter((r) => finIds.has(r.projectId) && monthKey(r.receivedOn) === k).map((r) => r.amount)),
      due: sum(payments.filter((m) => m.invoicedOn && m.dueDate && monthKey(m.dueDate) === k).map((m) => m.amount)),
    }));
    const receivedInPeriod = sum(data.receipts.filter((r) => finIds.has(r.projectId) && inPeriod(r.receivedOn)).map((r) => r.amount));

    // Aging of what has been invoiced and not yet received.
    const buckets = [["Not yet due", -Infinity, 0], ["1–30 days", 1, 30], ["31–60 days", 31, 60], ["61–90 days", 61, 90], ["Over 90 days", 91, Infinity]]
      .map(([label, lo, hi]) => ({ label, amount: 0, count: 0, lo, hi }));
    for (const m of payments) {
      if (!m.invoicedOn || m.status === "paid") continue;
      const late = m.dueDate ? daysBetween(m.dueDate, today) : 0;
      const b = buckets.find((x) => late >= x.lo && late <= x.hi);
      b.amount += m.amount - m.received; b.count += 1;
    }

    const soon = isoAdd(today, 30);
    const attention = {
      delivery: data.deliveryMilestones.filter((m) => ids.has(m.projectId) && m.targetDate >= isoAdd(today, -30) && m.targetDate <= soon),
      paymentsDue: payments.filter((m) => m.status !== "paid" && m.dueDate && m.dueDate <= soon).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      blockers: data.blockers.filter((b) => ids.has(b.projectId)),
    };
    return { kpi, statusRows, healthRows, portfolio, fin, totals, trend, receivedInPeriod, buckets, attention, payments };
  }, [data, f, today, yearAgo]);

  const nameOf = (id) => data.projects.find((p) => p.id === id)?.name || "";
  const cur = f.currency;
  const { kpi, totals } = view;

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div className="tfh-display" style={{ fontSize: 24, fontWeight: 600, display: "flex", alignItems: "center", gap: 10 }}>
            <Briefcase size={20} color="var(--accent)" /> Portfolio
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text-dim)" }}>Delivery and collections across every project, as of {isoToDisplay(today)}. Read-only.</div>
        </div>
      </div>

      <div className="tfh-card pmy-filters" style={{ padding: 10 }}>
        <select className="tfh-input" value={f.project} onChange={setFilter("project")} aria-label="Project">
          <option value="all">All projects</option>
          {data.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="tfh-input" value={f.client} onChange={setFilter("client")} aria-label="Client">
          <option value="all">All clients</option>
          {options.clients.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="tfh-input" value={f.pm} onChange={setFilter("pm")} aria-label="Project manager">
          <option value="all">All PMs</option>
          {options.pms.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select className="tfh-input" value={f.type} onChange={setFilter("type")} aria-label="Project type">
          <option value="all">All types</option>
          {Object.entries(PROJECT_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select className="tfh-input" value={f.status} onChange={setFilter("status")} aria-label="Status">
          <option value="all">Any status</option>
          {Object.entries(PROJECT_STATUS_META).map(([id, m]) => <option key={id} value={id}>{m.label}</option>)}
        </select>
        <select className="tfh-input" value={f.health} onChange={setFilter("health")} aria-label="Health">
          <option value="all">Any health</option>
          {Object.entries(HEALTH).map(([id, h]) => <option key={id} value={id}>{h.label}</option>)}
        </select>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-faint)" }}>
          Period
          <DateField value={f.from} onChange={(v) => setF((p) => ({ ...p, from: v || yearAgo }))} ariaLabel="Reporting period from" style={{ width: 130 }} />
          to
          <DateField value={f.to} onChange={(v) => setF((p) => ({ ...p, to: v || today }))} ariaLabel="Reporting period to" style={{ width: 130 }} />
        </span>
        <select className="tfh-input" value={f.currency} onChange={setFilter("currency")} aria-label="Currency">
          {options.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setF({ project: "all", client: "all", pm: "all", type: "all", status: "all", health: "all", currency: "BTN", from: yearAgo, to: today })}>Reset</button>
      </div>

      <div className="pmy-kpis">
        <StatTile label="Projects" value={kpi.total} sub={`${kpi.active} active`} icon={FolderKanban} />
        <StatTile label="Completed" value={kpi.completed} icon={CircleCheck} />
        <StatTile label="On hold" value={kpi.onHold} icon={Clock} />
        <StatTile label="Cancelled" value={kpi.cancelled} icon={X} />
        <StatTile label="At risk / off track" value={kpi.atRisk} tone={kpi.atRisk ? "var(--pri-medium)" : undefined} icon={AlertTriangle} />
        <StatTile label="Past target date" value={kpi.overdue} tone={kpi.overdue ? "var(--pri-high)" : undefined} icon={AlertCircle} />
      </div>

      <div className="pmy-stats-2col">
        <ChartCard title="Projects by status"><Donut rows={view.statusRows} total={kpi.total} caption="projects" /></ChartCard>
        <ChartCard title="Health" sub="Active and on-hold projects"><Donut rows={view.healthRows} total={sum(view.healthRows.map((r) => r.value))} caption="assessed" /></ChartCard>
      </div>

      <ChartCard title="Portfolio progress" sub="Delivery = completed parent tasks. Delayed projects first. Click a project for its summary.">
        <div className="pmy-portfolio-row head"><span>Project</span><span>PM · client</span><span>Planned end</span><span>Delivery</span><span>Milestones</span><span>Health</span></div>
        {view.portfolio.length === 0 && <div className="pmy-muted-line" style={{ padding: 10 }}>No projects match these filters.</div>}
        {view.portfolio.map((p) => {
          const pay = view.payments.filter((m) => m.projectId === p.id);
          return (
            <React.Fragment key={p.id}>
              <div className={`pmy-portfolio-row ${p.delayed ? "delayed" : ""}`} onClick={() => setOpenId(openId === p.id ? null : p.id)} role="button" tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter") setOpenId(openId === p.id ? null : p.id); }} aria-expanded={openId === p.id}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 600 }}>{p.name}</span>
                  <span style={{ display: "block", fontSize: 11, color: "var(--text-faint)" }}>
                    {PROJECT_TYPES[p.projectType]} · {PROJECT_STATUS_META[p.status]?.label}{p.delayed ? " · " : ""}{p.delayed && <b style={{ color: "var(--pri-high)" }}>Delayed</b>}
                  </span>
                </span>
                <span style={{ minWidth: 0, color: "var(--text-dim)" }}>{p.pmName || "—"}<span style={{ display: "block", fontSize: 11, color: "var(--text-faint)" }}>{p.clientName || "Internal"}</span></span>
                <span style={{ color: p.deadline && p.deadline < today && p.status !== "completed" ? "var(--pri-high)" : "var(--text-dim)" }}>{p.deadline ? isoToDisplay(p.deadline) : "—"}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="pmy-hbar" style={{ flex: 1 }} title={`${p.taskDone} of ${p.taskTotal} parent tasks done`}>
                    <span style={{ flex: p.taskDone, background: SERIES.done }} />
                    <span style={{ flex: Math.max(p.taskTotal - p.taskDone, 0), background: "var(--raised)" }} />
                  </span>
                  <span className="pmy-count" style={{ width: 34, textAlign: "right" }}>{p.pct}%</span>
                </span>
                <span style={{ color: "var(--text-dim)" }}>{p.milestoneTotal ? `${p.milestoneReached}/${p.milestoneTotal} reached` : "—"}</span>
                <span><HealthPill health={p.health} /></span>
              </div>
              {openId === p.id && (
                <div className="pmy-portfolio-detail">
                  <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginBottom: 8, color: "var(--text-dim)" }}>
                    <span>Start {isoToDisplay(p.startDate)}</span>
                    <span>Tasks {p.taskDone}/{p.taskTotal} done</span>
                    <span style={{ color: p.overdueTasks ? "var(--pri-high)" : undefined }}>{p.overdueTasks} overdue</span>
                    {p.contractValue != null && <span>Contract {fmtMoney(p.contractValue, p.currency)}</span>}
                  </div>
                  {pay.length > 0 ? (
                    <table className="pmy-pay-table">
                      <thead><tr><th>Payment milestone</th><th>Due</th><th className="num">Amount</th><th className="num">Received</th><th>Status</th></tr></thead>
                      <tbody>
                        {pay.map((m) => (
                          <tr key={m.id}>
                            <td>{m.title}</td><td>{m.dueDate ? isoToDisplay(m.dueDate) : "—"}</td>
                            <td className="num">{fmtMoney(m.amount, p.currency)}</td><td className="num">{fmtMoney(m.received, p.currency)}</td>
                            <td><PaymentStatus m={m} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : <div className="pmy-muted-line">No payment schedule{p.currency !== cur ? ` in ${cur}` : ""}.</div>}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </ChartCard>

      <div className="pmy-kpis">
        <StatTile money label="Contract value" value={fmtMoney(totals.contract, cur)} icon={Briefcase} />
        <StatTile money label="Invoiced" value={fmtMoney(totals.invoiced, cur)} icon={FileText} />
        <StatTile money label="Received" value={fmtMoney(totals.received, cur)} sub={`${totals.collection}% collected · ${fmtMoney(view.receivedInPeriod, cur)} in period`} tone="var(--success)" icon={CircleCheck} />
        <StatTile money label="Outstanding" value={fmtMoney(totals.outstanding, cur)} sub="invoiced, not yet received" icon={Clock} />
        <StatTile money label="Overdue" value={fmtMoney(totals.overdue, cur)} tone={totals.overdue ? "var(--pri-high)" : undefined} sub="invoiced and past due" icon={AlertCircle} />
        <StatTile money label="Unbilled" value={fmtMoney(totals.unbilled, cur)} sub="not invoiced yet" icon={Wallet} />
      </div>

      <div className="pmy-stats-2col">
        <ChartCard title="Collections by project" sub={`${cur}. Collection % = received ÷ contract.`} legend={[["Received", "var(--chart-done)"], ["Invoiced, unpaid", "var(--chart-open)"], ["Unbilled", "var(--chart-muted)"]]}>
          {view.fin.length === 0 ? <div className="pmy-muted-line">No contracts in {cur} for these filters.</div> : (
            <ResponsiveContainer width="100%" height={Math.max(140, view.fin.length * 38 + 30)}>
              <BarChart data={view.fin.map((r) => ({ ...r, label: `${r.name.length > 20 ? `${r.name.slice(0, 19)}…` : r.name} · ${r.pct}%` }))} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barCategoryGap={8}>
                <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
                <XAxis type="number" {...axisProps} tickFormatter={fmtCompact} />
                <YAxis type="category" dataKey="label" width={200} {...axisProps} axisLine={false} />
                <Tooltip {...tooltipProps} formatter={(v) => fmtMoney(v, cur)} />
                <Bar dataKey="received" name="Received" stackId="s" fill="var(--chart-done)" stroke="var(--panel)" strokeWidth={2} maxBarSize={18} />
                <Bar dataKey="invoicedUnpaid" name="Invoiced, unpaid" stackId="s" fill="var(--chart-open)" stroke="var(--panel)" strokeWidth={2} maxBarSize={18} />
                <Bar dataKey="unbilled" name="Unbilled" stackId="s" fill="var(--chart-muted)" stroke="var(--panel)" strokeWidth={2} radius={[0, 4, 4, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <ChartCard title="Collections trend" sub={`Verified receipts vs invoices due, by month · ${cur} · ${isoToDisplay(f.from)} – ${isoToDisplay(f.to)}`} legend={[["Received", "var(--chart-done)"], ["Invoices due", "var(--chart-open)"]]}>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={view.trend} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={10} />
              <YAxis {...axisProps} axisLine={false} tickFormatter={fmtCompact} width={52} />
              <Tooltip {...tooltipProps} formatter={(v) => fmtMoney(v, cur)} />
              <Bar dataKey="received" name="Received" fill="var(--chart-done)" radius={[3, 3, 0, 0]} maxBarSize={18} />
              <Bar dataKey="due" name="Invoices due" fill="var(--chart-open)" radius={[3, 3, 0, 0]} maxBarSize={18} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <div className="pmy-stats-2col">
        <ChartCard title="Needs attention" sub="Next 30 days, and anything late">
          {view.attention.blockers.length + view.attention.paymentsDue.length + view.attention.delivery.length === 0 && <div className="pmy-muted-line">Nothing needs attention.</div>}
          {view.attention.blockers.map((b) => (
            <div key={b.id} className="pmy-attn"><StateIcon status="blocked" size={13} /><span style={{ flex: 1 }}><b>Blocked:</b> {b.title} <span style={{ color: "var(--text-faint)" }}>· {nameOf(b.projectId)}</span></span></div>
          ))}
          {view.attention.paymentsDue.map((m) => (
            <div key={m.id} className="pmy-attn">
              <Wallet size={13} color={m.overdue ? "var(--pri-high)" : "var(--text-faint)"} />
              <span style={{ flex: 1 }}>{m.title} <span style={{ color: "var(--text-faint)" }}>· {nameOf(m.projectId)}</span></span>
              <span style={{ color: m.overdue ? "var(--pri-high)" : "var(--text-dim)", whiteSpace: "nowrap" }}>{isoToDisplay(m.dueDate)}</span>
              <PaymentStatus m={m} />
            </div>
          ))}
          {view.attention.delivery.map((m) => (
            <div key={m.id} className="pmy-attn">
              <Milestone size={13} color="var(--text-faint)" />
              <span style={{ flex: 1 }}>{m.title} <span style={{ color: "var(--text-faint)" }}>· {nameOf(m.projectId)}</span></span>
              <span style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{isoToDisplay(m.targetDate)} · {relativeDay(daysFromToday(m.targetDate))}</span>
            </div>
          ))}
        </ChartCard>
        <ChartCard title="Receivables aging" sub={`Invoiced and unpaid, by days past due · ${cur}`}>
          {view.buckets.map((b) => {
            const max = Math.max(1, ...view.buckets.map((x) => x.amount));
            const tone = b.lo > 60 ? "var(--chart-overdue)" : b.lo > 0 ? "var(--chart-risk)" : "var(--chart-open)";
            return (
              <div key={b.label} className="pmy-hrow">
                <span style={{ width: 100 }}>{b.label}</span>
                <span className="pmy-hbar" style={{ background: "transparent" }}><span style={{ width: `${(b.amount / max) * 100}%`, background: tone, borderRadius: 3 }} /></span>
                <span className="pmy-count" style={{ width: 150, textAlign: "right" }}>{fmtMoney(b.amount, cur)}{b.count ? ` · ${b.count}` : ""}</span>
              </div>
            );
          })}
        </ChartCard>
      </div>
    </div>
  );
};
