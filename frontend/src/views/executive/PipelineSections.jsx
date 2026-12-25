// CEO/CTO: tender pipeline and delivery lifecycle (BRD v2.2 §5). Read-only
// counts, dates and exceptions; no editing from here.
import { useEffect, useState } from "react";
import { AlertTriangle, Award, CalendarClock, FileSignature, Hourglass, ShieldCheck, Trophy } from "lucide-react";
import { api } from "../../api.js";
import { getSocket } from "../../socket.js";
import { isoToDisplay, localDateStr } from "../../lib/dates.js";
import { fmtMoney } from "../../lib/money.js";
import { countdown, TENDER_STATUS } from "../../lib/tenders.js";
import { AMC_STATUS, WARRANTY_STATUS } from "../../lib/lifecycle.js";
import { ChartCard, StatTile } from "../dashboard/statistics.jsx";

const PIPELINE = ["identified", "eligibility", "bid_decision", "in_preparation", "internal_review", "ready", "submitted", "under_evaluation", "awarded", "unsuccessful"];

const useExecData = (load, events) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let timer;
    const run = () => load().then((d) => alive && (setData(d), setError(""))).catch((e) => alive && setError(e.message));
    run();
    const soon = () => { clearTimeout(timer); timer = setTimeout(run, 800); };
    const socket = getSocket();
    events.forEach((ev) => socket?.on(ev, soon));
    return () => { alive = false; clearTimeout(timer); events.forEach((ev) => socket?.off(ev, soon)); };
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error };
};

const Bars = ({ rows }) => {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return rows.map((r) => (
    <div key={r.label} className="pmy-hrow">
      <span style={{ width: 150 }}>{r.label}</span>
      <span className="pmy-hbar"><span style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></span>
      <span className="tfh-mono" style={{ width: 28, textAlign: "right" }}>{r.value}</span>
    </div>
  ));
};

export const TenderPipeline = ({ workspaceId }) => {
  const { data, error } = useExecData(() => api.getExecutiveTenders(workspaceId), ["notification:new", "projects:changed"]);
  if (error) return <div className="tfh-card pmy-error-card">{error}</div>;
  if (!data) return null;
  const exceptions = ["no_bid", "withdrawn", "cancelled", "deadline_missed"].reduce((n, k) => n + data.byStatus[k], 0);
  return (
    <section className="pmy-exec-section" aria-labelledby="exec-tenders">
      <h2 id="exec-tenders" className="pmy-exec-heading">Tender pipeline</h2>
      <div className="pmy-kpis">
        <StatTile label="Active tenders" value={data.active.length} icon={FileSignature} />
        <StatTile label="Closing in 30 days" value={data.upcoming.length} icon={CalendarClock} />
        <StatTile label="Bids submitted" value={data.submitted} icon={Hourglass} />
        <StatTile label="Win rate" value={data.winRate === null ? "N/A" : `${data.winRate}%`} sub="awarded ÷ (awarded + unsuccessful)" icon={Trophy} />
        <StatTile label="Awarded value" value={fmtMoney(data.awardedValue)} icon={Award} />
        <StatTile label="Awaiting handover" value={data.awaitingHandover.length} tone={data.awaitingHandover.length ? "var(--pri-medium)" : undefined} icon={AlertTriangle} />
      </div>
      <div className="pmy-stats-2col">
        <ChartCard title="By stage and outcome" sub={`${data.total} tenders${exceptions ? ` · ${exceptions} no-bid, withdrawn, cancelled or missed` : ""}`}>
          <Bars rows={PIPELINE.map((k) => ({ label: TENDER_STATUS[k].label, value: data.byStatus[k], color: TENDER_STATUS[k].color }))} />
        </ChartCard>
        <ChartCard title="Active tenders" sub="Preparation progress and deadline">
          {data.active.length === 0 && <div className="pmy-muted-line">No active tenders.</div>}
          {data.active.map((t) => (
            <div key={t.id} className="pmy-hrow" title={t.title}>
              <span style={{ width: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><span className="tfh-mono pmy-faint">{t.code}</span> {t.title}</span>
              <span className="pmy-hbar">{t.progress.percent !== null && <span style={{ width: `${t.progress.percent}%`, background: "var(--chart-done)" }} />}</span>
              <span style={{ width: 120, textAlign: "right", fontSize: 11.5 }} className={t.daysRemaining !== null && t.daysRemaining <= 3 ? "pmy-overdue" : "pmy-faint"}>
                {t.progress.percent === null ? "Not configured" : `${t.progress.percent}%`} · {countdown(t.daysRemaining) || "no deadline"}
              </span>
            </div>
          ))}
          {data.awaitingHandover.map((t) => <div key={t.id} className="pmy-attn"><Award size={13} /> <span style={{ flex: 1 }}><b>Awarded, not yet a project:</b> {t.title}</span></div>)}
        </ChartCard>
      </div>
    </section>
  );
};

export const DeliveryLifecycle = ({ workspaceId }) => {
  const { data, error } = useExecData(() => api.getExecutiveLifecycle(workspaceId), ["notification:new", "projects:changed"]);
  if (error) return <div className="tfh-card pmy-error-card">{error}</div>;
  if (!data) return null;
  const w = data.warranty;
  const a = data.amc;
  const today = localDateStr();
  return (
    <section className="pmy-exec-section" aria-labelledby="exec-lifecycle">
      <h2 id="exec-lifecycle" className="pmy-exec-heading">Delivery lifecycle</h2>
      <div className="pmy-kpis">
        <StatTile label="UAT signed off" value={data.uat.signedOff} icon={ShieldCheck} />
        <StatTile label="Awaiting sign-off" value={data.uat.awaitingSignoff} tone={data.uat.awaitingSignoff ? "var(--pri-medium)" : undefined} icon={Hourglass} />
        <StatTile label="UAT overdue" value={data.uat.overdue} tone={data.uat.overdue ? "var(--pri-high)" : undefined} icon={AlertTriangle} />
        <StatTile label="Warranty active" value={w.active + w.expiring_soon} sub={`${w.expiring_soon} expiring soon · ${w.expired} expired`} icon={ShieldCheck} />
        <StatTile label="AMC active" value={a.active + a.expiring_soon} sub={`${a.upcoming} upcoming · ${a.expired} expired`} icon={CalendarClock} />
        <StatTile label="Renewals due" value={a.renewalDue} tone={a.renewalDue ? "var(--pri-medium)" : undefined} icon={AlertTriangle} />
      </div>
      <div className="pmy-stats-2col">
        <ChartCard title="Projects" sub="UAT, warranty and AMC at a glance">
          <table className="pmy-pay-table">
            <thead><tr><th>Project</th><th>UAT</th><th>Warranty</th><th>AMC</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.projectId}>
                  <td>{r.projectName}</td>
                  <td>{r.uat.mandatory ? `${r.uat.signedOff}/${r.uat.mandatory} signed off` : "—"}{r.uat.overdue ? <span className="pmy-overdue"> · overdue</span> : ""}</td>
                  <td style={{ color: r.warranty ? WARRANTY_STATUS[r.warranty.status]?.color : undefined }}>{r.warranty ? `${WARRANTY_STATUS[r.warranty.status].label}${r.warranty.end ? ` · ${isoToDisplay(r.warranty.end)}` : ""}` : "—"}</td>
                  <td style={{ color: r.amc ? AMC_STATUS[r.amc.status]?.color : undefined }}>{r.amc ? `${AMC_STATUS[r.amc.status].label}${r.amc.end ? ` · ${isoToDisplay(r.amc.end)}` : ""}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ChartCard>
        <ChartCard title="Exceptions" sub={`As of ${isoToDisplay(today)}`}>
          {data.exceptions.length === 0 && <div className="pmy-muted-line">Nothing needs attention.</div>}
          {data.exceptions.map((x) => <div key={x.projectId} className="pmy-attn"><AlertTriangle size={13} color="var(--pri-medium)" /><span style={{ flex: 1 }}><b>{x.projectName}:</b> {x.attention.join(", ")}</span></div>)}
        </ChartCard>
      </div>
    </section>
  );
};
