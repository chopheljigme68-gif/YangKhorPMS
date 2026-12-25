// BA/PM lifecycle register (BRD v2.2 §8): UAT and sign-off, warranty and AMC
// for the projects you run. Statuses come from the server, which derives the
// date-based ones from confirmed dates only.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Download, Plus, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { assignable } from "../roles.js";
import { isoToDisplay } from "../lib/dates.js";
import { memberById } from "../lib/format.js";
import { AMC_APPROVAL, AMC_STATUS, daysLabel, RETEST, SEVERITY, TRIGGERS, UAT_STATUS, WARRANTY_STATUS } from "../lib/lifecycle.js";
import { DateField } from "../components/DateField.jsx";
import { Spinner } from "../components/common.jsx";

const Pill = ({ meta }) => (meta ? <span className="pmy-pill" style={{ color: meta.color }}><i />{meta.label}</span> : <span className="pmy-faint">—</span>);
const d = (iso) => (iso ? isoToDisplay(iso) : "—");
const Field = ({ label, children, wide }) => <label className={`pmy-field ${wide ? "wide" : ""}`}><span>{label}</span>{children}</label>;

export const LifecycleView = ({ workspaceId, users }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null);
  const [f, setF] = useState({ q: "", client: "all", uat: "all", cover: "all", attention: false });
  const load = useCallback(async () => {
    try { setData(await api.getLifecycle(workspaceId)); setError(""); } catch (err) { setError(err.message); }
  }, [workspaceId]);
  useEffect(() => { load(); }, [load]);

  const clients = useMemo(() => [...new Set((data?.rows || []).map((r) => r.clientName).filter(Boolean))].sort(), [data]);
  const rows = useMemo(() => (data?.rows || []).filter((r) => {
    if (f.client !== "all" && r.clientName !== f.client) return false;
    if (f.uat !== "all" && r.uat.status !== f.uat) return false;
    if (f.cover !== "all" && r.warranty?.status !== f.cover && r.amc?.status !== f.cover) return false;
    if (f.attention && !r.attention.length) return false;
    const q = f.q.trim().toLowerCase();
    return !q || r.projectName.toLowerCase().includes(q) || r.clientName.toLowerCase().includes(q);
  }), [data, f]);

  if (openId) return <ProjectLifecycle workspaceId={workspaceId} projectId={openId} users={users} onBack={() => { setOpenId(null); load(); }} />;
  if (error) return <div className="tfh-card pmy-error-card">{error}</div>;
  if (!data) return <div className="pmy-view-loading"><Spinner /></div>;
  const exportCsv = (register) => api.downloadAuthorised(`/workspaces/${workspaceId}/lifecycle/export.csv?register=${register}`, `${register}-register.csv`).catch((e) => window.alert(e.message));

  return (
    <div className="tfh-fade-in pmy-page">
      <div className="pmy-page-head">
        <div>
          <div className="tfh-display pmy-page-title">Lifecycle</div>
          <div className="pmy-page-sub">UAT and sign-off, warranty and AMC for your projects. "Expiring soon" means within {data.expiringSoonDays} days.</div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[["uat", "UAT"], ["warranty", "Warranty"], ["amc", "AMC"], ["overdue", "Overdue"]].map(([k, l]) => (
            <button key={k} className="tfh-btn tfh-btn-ghost" onClick={() => exportCsv(k)}><Download size={13} /> {l}</button>
          ))}
        </div>
      </div>
      <div className="pmy-filters">
        <input className="tfh-input" placeholder="Search project or client" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search" />
        <select className="tfh-input" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} aria-label="Client"><option value="all">All clients</option>{clients.map((c) => <option key={c}>{c}</option>)}</select>
        <select className="tfh-input" value={f.uat} onChange={(e) => setF({ ...f, uat: e.target.value })} aria-label="UAT status"><option value="all">Any UAT status</option>{Object.entries(UAT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <select className="tfh-input" value={f.cover} onChange={(e) => setF({ ...f, cover: e.target.value })} aria-label="Coverage status">
          <option value="all">Any coverage</option>{Object.entries({ ...WARRANTY_STATUS, ...AMC_STATUS }).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <label className="pmy-check-row"><input type="checkbox" checked={f.attention} onChange={(e) => setF({ ...f, attention: e.target.checked })} /> Needs attention</label>
      </div>
      <div className="tfh-card" style={{ overflowX: "auto" }}>
        {rows.length === 0 ? <div className="pmy-empty-state">{data.rows.length ? "No projects match these filters." : "You don't run any projects yet."}</div> : (
          <table className="pmy-pay-table pmy-clickable">
            <thead><tr><th>Project</th><th>UAT</th><th>Target / sign-off</th><th>Findings</th><th>Warranty</th><th>AMC</th><th>Renewal due</th><th>Attention</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.projectId} onClick={() => setOpenId(r.projectId)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpenId(r.projectId)} className={r.attention.length ? "attn" : ""}>
                  <td><b>{r.projectName}</b><div className="pmy-faint">{r.clientName || "—"}</div></td>
                  <td><Pill meta={UAT_STATUS[r.uat.status]} />{r.uat.mandatory > 0 && <div className="pmy-faint">{r.uat.signedOff}/{r.uat.mandatory} mandatory signed off</div>}</td>
                  <td>{r.uat.signoffDate ? <>Signed {d(r.uat.signoffDate)}</> : r.uat.targetEnd ? <span className={r.uat.overdue ? "pmy-overdue" : ""}>Target {d(r.uat.targetEnd)}</span> : "—"}</td>
                  <td>{r.openFindings || "—"}</td>
                  <td><Pill meta={r.warranty && WARRANTY_STATUS[r.warranty.status]} />{r.warranty?.end && <div className="pmy-faint">{d(r.warranty.start)} – {d(r.warranty.end)} · {daysLabel(r.warranty.daysRemaining)}</div>}</td>
                  <td><Pill meta={r.amc && AMC_STATUS[r.amc.status]} />{r.amc?.end && <div className="pmy-faint">{d(r.amc.start)} – {d(r.amc.end)}</div>}</td>
                  <td>{d(r.renewalDue)}</td>
                  <td>{r.attention.map((a) => <span key={a} className="pmy-tag warn">{a}</span>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* One project                                                          */
/* ------------------------------------------------------------------ */
const ProjectLifecycle = ({ workspaceId, projectId, users, onBack }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null); // { kind, record|null, parentId }
  const load = useCallback(async () => {
    try { setData(await api.getProjectLifecycle(workspaceId, projectId)); setError(""); } catch (err) { setError(err.message); }
  }, [workspaceId, projectId]);
  useEffect(() => { load(); }, [load]);
  if (error) return <div className="tfh-card pmy-error-card">{error} <button className="tfh-btn tfh-btn-ghost" onClick={onBack}>Back</button></div>;
  if (!data) return <div className="pmy-view-loading"><Spinner /></div>;
  const s = data.summary;
  const remove = async (kind, rec, label) => {
    if (!window.confirm(`Remove ${label}?`)) return;
    try { await api.lifecycleDelete(workspaceId, kind, rec.id); await load(); } catch (err) { window.alert(err.message); }
  };
  const form = (kind, record = null, parentId = projectId) => setEditing({ kind, record, parentId });
  const editor = (kind, rec) => editing && editing.kind === kind && (editing.record?.id || null) === (rec?.id || null) && (
    <RecordForm workspaceId={workspaceId} {...editing} users={users} suggestedAmcStart={data.suggestedAmcStart} onDone={async () => { setEditing(null); await load(); }} onCancel={() => setEditing(null)} />
  );

  return (
    <div className="tfh-fade-in pmy-page">
      <button className="tfh-btn tfh-btn-ghost" onClick={onBack} style={{ alignSelf: "flex-start" }}><ArrowLeft size={14} /> All projects</button>
      <div className="tfh-card pmy-section pmy-tender-head">
        <div style={{ flex: 1 }}>
          <div className="tfh-display" style={{ fontSize: 22, fontWeight: 600 }}>{data.project.name}</div>
          <div className="pmy-faint">{data.project.clientName || "No client recorded"}</div>
        </div>
        <div className="pmy-tender-facts">
          <div><span>UAT</span><Pill meta={UAT_STATUS[s.uat.status]} /></div>
          <div><span>Warranty</span><Pill meta={s.warranty && WARRANTY_STATUS[s.warranty.status]} /></div>
          <div><span>AMC</span><Pill meta={s.amc && AMC_STATUS[s.amc.status]} /></div>
        </div>
      </div>
      {s.flags.map((fl) => <div key={fl.message} className="pmy-flag"><AlertTriangle size={14} /> {fl.message}. Check the contract; nothing is assumed.</div>)}

      <section className="tfh-card pmy-section">
        <div className="pmy-section-head"><h2 className="pmy-section-title">UAT cycles</h2>{!editing && <button className="tfh-btn tfh-btn-ghost" onClick={() => form("uat")}><Plus size={14} /> Add cycle</button>}</div>
        {editor("uat", null)}
        {data.cycles.length === 0 && !editing && <div className="pmy-empty-state">No UAT cycles yet.</div>}
        {data.cycles.map((c) => (
          <div key={c.id} className="pmy-lc-card">
            {editor("uat", c) || (
              <>
                <div className="pmy-lc-head">
                  <b>{c.name}</b>{!c.mandatory && <span className="pmy-tag">Optional</span>}<Pill meta={UAT_STATUS[c.status]} />{c.overdue && <span className="pmy-tag warn">Overdue</span>}
                  <span style={{ flex: 1 }} />
                  <button className="tfh-btn tfh-btn-ghost" onClick={() => form("uat", c)}>Edit</button>
                  <button className="tfh-btn tfh-btn-ghost" onClick={() => remove("uat", c, `the cycle "${c.name}"`)} aria-label={`Remove ${c.name}`}><Trash2 size={13} /></button>
                </div>
                <div className="pmy-lc-grid">
                  <span>Planned <b>{d(c.plannedStart)} – {d(c.plannedEnd)}</b></span>
                  <span>Actual <b>{d(c.actualStart)} – {d(c.actualEnd)}</b></span>
                  <span>Cases <b>{c.casesExecuted}/{c.casesPlanned}</b> executed{c.progress !== null ? ` (${c.progress}%)` : " (N/A)"} · {c.casesPassed} passed · {c.casesFailed} failed · {c.casesBlocked} blocked</span>
                  <span>QA <b>{memberById(users, c.qaId)?.name || "—"}</b> · client contact <b>{c.clientContact || "—"}</b></span>
                  {c.status === "signed_off" && <span>Signed off <b>{d(c.signoffDate)}</b> by <b>{c.signoffBy}</b> · {c.signoffEvidence}{c.acceptedExceptions && ` · exceptions: ${c.acceptedExceptions}`}</span>}
                  {c.statusReason && <span>Reason: {c.statusReason}</span>}
                </div>
                <Findings workspaceId={workspaceId} cycle={c} findings={data.findings.filter((x) => x.cycleId === c.id)} users={users} onChange={load} />
              </>
            )}
          </div>
        ))}
      </section>

      <section className="tfh-card pmy-section">
        <div className="pmy-section-head"><h2 className="pmy-section-title">Warranty</h2>{!editing && <button className="tfh-btn tfh-btn-ghost" onClick={() => form("warranty")}><Plus size={14} /> Add warranty</button>}</div>
        {editor("warranty", null)}
        {data.warranties.length === 0 && !editing && <div className="pmy-empty-state">No warranty recorded.</div>}
        {data.warranties.map((w) => (
          <div key={w.id} className="pmy-lc-card">
            {editor("warranty", w) || (
              <>
                <div className="pmy-lc-head"><b>{w.label || "Warranty"}</b><Pill meta={WARRANTY_STATUS[w.status]} /><span className="pmy-faint">{daysLabel(w.daysRemaining)}</span><span style={{ flex: 1 }} />
                  <button className="tfh-btn tfh-btn-ghost" onClick={() => form("warranty", w)}>Edit</button>
                  <button className="tfh-btn tfh-btn-ghost" onClick={() => remove("warranty", w, "this warranty")} aria-label="Remove warranty"><Trash2 size={13} /></button></div>
                <div className="pmy-lc-grid">
                  {w.applicable ? <>
                    <span>{w.durationMonths ? `${w.durationMonths} months from ` : "From "}<b>{TRIGGERS[w.triggerEvent]}</b>{w.triggerDate ? ` (${d(w.triggerDate)})` : " (not yet happened)"}</span>
                    <span>Confirmed <b>{d(w.confirmedStart)} – {d(w.confirmedEnd)}</b>{w.plannedStart && ` · planned ${d(w.plannedStart)} – ${d(w.plannedEnd)}`}</span>
                    <span>Support owner <b>{memberById(users, w.ownerId)?.name || "—"}</b>{w.contractClause && ` · ${w.contractClause}`}</span>
                    {w.evidence && <span>Evidence: {w.evidence}</span>}
                  </> : <span>Not applicable: {w.naReason}</span>}
                </div>
              </>
            )}
          </div>
        ))}
      </section>

      <section className="tfh-card pmy-section">
        <div className="pmy-section-head"><h2 className="pmy-section-title">AMC</h2>{!editing && <button className="tfh-btn tfh-btn-ghost" onClick={() => form("amc")}><Plus size={14} /> Add AMC term</button>}</div>
        {data.suggestedAmcStart && <div className="pmy-faint">Suggestion only: warranty ends the day before {d(data.suggestedAmcStart)}. An AMC never starts by itself; it needs approval and confirmed dates.</div>}
        {editor("amc", null)}
        {data.amc.length === 0 && !editing && <div className="pmy-empty-state">No AMC terms.</div>}
        {data.amc.map((a) => (
          <div key={a.id} className="pmy-lc-card">
            {editor("amc", a) || (
              <>
                <div className="pmy-lc-head"><b>{a.contractRef || "AMC term"}</b>{a.previousTermId && <span className="pmy-tag">Renewal</span>}<Pill meta={AMC_STATUS[a.status]} /><span className="pmy-faint">{daysLabel(a.daysRemaining)}</span><span style={{ flex: 1 }} />
                  {!data.amc.some((x) => x.previousTermId === a.id) && a.applicable && <button className="tfh-btn tfh-btn-ghost" onClick={() => api.renewAmc(workspaceId, a.id).then(load).catch((e) => window.alert(e.message))}><RefreshCw size={13} /> Propose renewal</button>}
                  <button className="tfh-btn tfh-btn-ghost" onClick={() => form("amc", a)}>Edit</button>
                  <button className="tfh-btn tfh-btn-ghost" onClick={() => remove("amc", a, "this AMC term")} aria-label="Remove AMC term"><Trash2 size={13} /></button></div>
                <div className="pmy-lc-grid">
                  {a.applicable ? <>
                    <span>Approval <b>{AMC_APPROVAL[a.approvalStatus]}</b> · coverage <b>{d(a.confirmedStart)} – {d(a.confirmedEnd)}</b>{a.plannedStart && ` · planned ${d(a.plannedStart)} – ${d(a.plannedEnd)}`}</span>
                    <span>Renewal due <b>{d(a.renewalDue)}</b> · owner <b>{memberById(users, a.renewalOwnerId)?.name || "—"}</b> · support <b>{memberById(users, a.supportOwnerId)?.name || "—"}</b></span>
                    {(a.scope || a.sla) && <span>{a.scope}{a.sla && ` · SLA: ${a.sla}`}</span>}
                    {a.nextAction && <span>Next action: <b>{a.nextAction}</b></span>}
                    {a.agreementEvidence && <span>Agreement: {a.agreementEvidence}</span>}
                  </> : <span>Not applicable: {a.naReason}</span>}
                </div>
              </>
            )}
          </div>
        ))}
      </section>

      {data.events.length > 0 && (
        <section className="tfh-card pmy-section">
          <h2 className="pmy-section-title">History</h2>
          {data.events.map((e) => <div key={e.id} className="pmy-event"><span className="pmy-faint tfh-mono">{new Date(e.createdAt).toLocaleDateString([], { day: "2-digit", month: "short" })}</span><span>{e.message}{e.reason && <span className="pmy-faint"> · {e.reason}</span>}</span><span className="pmy-faint">{e.actorName}</span></div>)}
        </section>
      )}
    </div>
  );
};

const Findings = ({ workspaceId, cycle, findings, users, onChange }) => {
  const [adding, setAdding] = useState(false);
  const [x, setX] = useState({ title: "", severity: "medium", ownerId: "", targetFix: "" });
  const act = (fn) => fn().then(onChange).catch((e) => window.alert(e.message));
  return (
    <div className="pmy-findings">
      {findings.map((fi) => (
        <div key={fi.id} className="pmy-finding">
          <span className={`pmy-sev ${fi.severity}`}>{SEVERITY[fi.severity]}</span>
          <span style={{ flex: 1, minWidth: 0 }}>{fi.title} <span className="pmy-faint">· {memberById(users, fi.ownerId)?.name || "unassigned"}{fi.targetFix && ` · fix by ${d(fi.targetFix)}`}</span></span>
          <select className="tfh-input" value={fi.retestStatus} onChange={(e) => act(() => api.lifecycleUpdate(workspaceId, "finding", fi.id, { retestStatus: e.target.value }))} aria-label={`Retest status of ${fi.title}`}>
            {Object.entries(RETEST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="tfh-btn tfh-btn-ghost" onClick={() => window.confirm("Remove this finding?") && act(() => api.lifecycleDelete(workspaceId, "finding", fi.id))} aria-label={`Remove ${fi.title}`}><Trash2 size={12} /></button>
        </div>
      ))}
      {adding ? (
        <form className="pmy-add-item" onSubmit={(e) => { e.preventDefault(); act(() => api.lifecycleCreate(workspaceId, "finding", cycle.id, { ...x, ownerId: x.ownerId || null, targetFix: x.targetFix || null })).then(() => { setAdding(false); setX({ title: "", severity: "medium", ownerId: "", targetFix: "" }); }); }}>
          <input autoFocus className="tfh-input" placeholder="Finding" value={x.title} onChange={(e) => setX({ ...x, title: e.target.value })} aria-label="Finding" />
          <select className="tfh-input" value={x.severity} onChange={(e) => setX({ ...x, severity: e.target.value })} aria-label="Severity">{Object.entries(SEVERITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select className="tfh-input" value={x.ownerId} onChange={(e) => setX({ ...x, ownerId: e.target.value })} aria-label="Owner"><option value="">Owner…</option>{assignable(users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <DateField value={x.targetFix} onChange={(v) => setX({ ...x, targetFix: v })} ariaLabel="Target fix date" />
          <button className="tfh-btn tfh-btn-accent" disabled={!x.title.trim()}>Add</button>
          <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => setAdding(false)}>Cancel</button>
        </form>
      ) : <button className="tfh-btn tfh-btn-ghost" onClick={() => setAdding(true)}><Plus size={13} /> Add finding</button>}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Add / edit a UAT cycle, warranty or AMC term                          */
/* ------------------------------------------------------------------ */
const FORMS = {
  uat: [
    ["name", "Cycle (phase, module or release)", "text", { wide: true, required: true }], ["mandatory", "Mandatory for project sign-off", "bool"],
    ["status", "Status", "enum", { options: Object.fromEntries(Object.entries(UAT_STATUS).map(([k, v]) => [k, v.label])) }],
    ["statusReason", "Reason (deferred / not applicable)", "text", { wide: true, show: (v) => ["deferred", "not_applicable"].includes(v.status) }],
    ["plannedStart", "Planned start", "date", { audited: true }], ["plannedEnd", "Planned end", "date", { audited: true }],
    ["actualStart", "Actual start", "date"], ["actualEnd", "Actual end", "date"],
    ["qaId", "QA", "user"], ["clientContact", "Client contact", "text"], ["environment", "UAT environment", "text"],
    ["casesPlanned", "Cases planned", "int"], ["casesExecuted", "Executed", "int"], ["casesPassed", "Passed", "int"], ["casesFailed", "Failed", "int"], ["casesBlocked", "Blocked", "int"],
    ["scope", "Scope", "area", { wide: true }],
    ["signoffDate", "Sign-off date", "date", { show: (v) => v.status === "signed_off" }], ["signoffBy", "Client's authorised signatory", "text", { show: (v) => v.status === "signed_off" }],
    ["signoffEvidence", "Sign-off letter / email / document", "text", { wide: true, show: (v) => v.status === "signed_off" }],
    ["acceptedExceptions", "Accepted exceptions", "text", { wide: true, show: (v) => v.status === "signed_off" }], ["remarks", "Remarks", "area", { wide: true }],
  ],
  warranty: [
    ["label", "Contract / phase", "text"], ["applicable", "Warranty applies", "bool"], ["naReason", "Why it doesn't apply", "text", { wide: true, show: (v) => v.applicable === false }],
    ["durationMonths", "Duration (months)", "int", { nullable: true }], ["triggerEvent", "Starts from", "enum", { options: TRIGGERS }], ["triggerDate", "Qualifying event date", "date"],
    ["plannedStart", "Planned start", "date"], ["plannedEnd", "Planned end", "date"],
    ["confirmedStart", "Confirmed start", "date", { audited: true }], ["confirmedEnd", "Confirmed end", "date", { audited: true }],
    ["ownerId", "Support owner", "user"], ["contractClause", "Contract clause", "text", { wide: true }],
    ["evidence", "Evidence (go-live / acceptance, commencement letter)", "text", { wide: true }], ["remarks", "Remarks", "area", { wide: true }],
  ],
  amc: [
    ["contractRef", "Contract reference", "text"], ["applicable", "AMC applies", "bool"], ["naReason", "Why it doesn't apply", "text", { wide: true, show: (v) => v.applicable === false }],
    ["approvalStatus", "Commercial approval", "enum", { options: AMC_APPROVAL }], ["durationMonths", "Duration (months)", "int", { nullable: true }],
    ["plannedStart", "Planned start", "date"], ["plannedEnd", "Planned end", "date"],
    ["confirmedStart", "Confirmed start (signed agreement)", "date", { audited: true }], ["confirmedEnd", "Confirmed end", "date", { audited: true }],
    ["renewalDue", "Renewal / approval due", "date", { audited: true }], ["renewalOwnerId", "Renewal owner", "user"], ["supportOwnerId", "Support owner", "user"],
    ["scope", "Service scope", "area", { wide: true }], ["sla", "SLA", "text", { wide: true }],
    ["agreementEvidence", "Signed agreement / approval evidence", "text", { wide: true }], ["nextAction", "Next action", "text", { wide: true }], ["remarks", "Remarks", "area", { wide: true }],
  ],
};
const DEFAULTS = {
  uat: { mandatory: true, status: "not_scheduled", casesPlanned: 0, casesExecuted: 0, casesPassed: 0, casesFailed: 0, casesBlocked: 0 },
  warranty: { applicable: true, triggerEvent: "go_live" },
  amc: { applicable: true, approvalStatus: "not_initiated" },
};

const RecordForm = ({ workspaceId, kind, record, parentId, users, suggestedAmcStart, onDone, onCancel }) => {
  const fields = FORMS[kind];
  const [v, setV] = useState(() => ({ ...DEFAULTS[kind], ...(kind === "amc" && !record && suggestedAmcStart ? { plannedStart: suggestedAmcStart } : {}), ...(record || {}) }));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changedAudited = record ? fields.filter(([k, , , o = {}]) => o.audited && record[k] && (v[k] || null) !== record[k]) : [];
  const submit = async (e) => {
    e.preventDefault();
    const body = {};
    for (const [k, , type, o = {}] of fields) {
      if (o.show && !o.show(v)) continue;
      let val = v[k];
      if (type === "int") val = val === "" || val === undefined || val === null ? (o.nullable ? null : 0) : Number(val);
      if (type === "date" || type === "user") val = val || null;
      if (!record || val !== record[k]) body[k] = val;
    }
    if (changedAudited.length) body.changeReason = reason;
    setBusy(true); setError("");
    try {
      if (record) await api.lifecycleUpdate(workspaceId, kind, record.id, body);
      else await api.lifecycleCreate(workspaceId, kind, parentId, body);
      await onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  const input = ([k, label, type, o = {}]) => {
    if (o.show && !o.show(v)) return null;
    const set = (val) => setV((x) => ({ ...x, [k]: val }));
    let control;
    if (type === "bool") control = <input type="checkbox" checked={v[k] !== false} onChange={(e) => set(e.target.checked)} />;
    else if (type === "date") control = <DateField value={v[k] || ""} onChange={set} ariaLabel={label} />;
    else if (type === "int") control = <input className="tfh-input tfh-mono" inputMode="numeric" value={v[k] ?? ""} onChange={(e) => set(e.target.value.replace(/\D/g, ""))} />;
    else if (type === "enum") control = <select className="tfh-input" value={v[k]} onChange={(e) => set(e.target.value)}>{Object.entries(o.options).map(([ok, ol]) => <option key={ok} value={ok}>{ol}</option>)}</select>;
    else if (type === "user") control = <select className="tfh-input" value={v[k] || ""} onChange={(e) => set(e.target.value)}><option value="">—</option>{assignable(users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>;
    else if (type === "area") control = <textarea className="tfh-input" rows={2} value={v[k] || ""} onChange={(e) => set(e.target.value)} />;
    else control = <input className="tfh-input" value={v[k] || ""} onChange={(e) => set(e.target.value)} required={o.required} />;
    return <Field key={k} label={label} wide={o.wide}>{control}</Field>;
  };
  return (
    <form className="pmy-form pmy-lc-form" onSubmit={submit} aria-label={record ? `Edit ${kind}` : `New ${kind}`}>
      <div className="pmy-form-grid">{fields.map(input)}</div>
      {changedAudited.length > 0 && (
        <Field label={`Reason for changing ${changedAudited.map(([, l]) => l.toLowerCase()).join(", ")} (correction or extension; required)`} wide>
          <input className="tfh-input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      {error && <div className="pmy-form-warn" role="alert">{error}</div>}
      <div className="pmy-form-actions"><button type="button" className="tfh-btn tfh-btn-ghost" onClick={onCancel}>Cancel</button><button className="tfh-btn tfh-btn-accent" disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>
    </form>
  );
};
