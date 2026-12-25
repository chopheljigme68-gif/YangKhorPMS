// Tenders (BRD v2.2 §7): the register, a tender's details and checklist,
// documents, award handover and history. Procurement and admins manage;
// contributors see the tenders they work on and update their own items.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, FileUp, Link2, Lock, Plus, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { getSocket } from "../socket.js";
import { assignable } from "../roles.js";
import { isoToDisplay, localDateStr } from "../lib/dates.js";
import { fmtMoney } from "../lib/money.js";
import {
  AFTER_SUBMISSION, BID_SECURITY_STATUS, countdown, DOC_CATEGORIES, FINANCIAL_DOC_CATEGORIES, ITEM_STATUS, NEEDS_REASON,
  TENDER_CLOSED, TENDER_STATUS, TENDER_TYPES,
} from "../lib/tenders.js";
import { DateField } from "../components/DateField.jsx";
import { Avatar, Spinner } from "../components/common.jsx";
import { memberById } from "../lib/format.js";

const Pill = ({ meta }) => <span className="pmy-pill" style={{ color: meta?.color }}><i />{meta?.label}</span>;
const Field = ({ label, children, wide }) => (
  <label className={`pmy-field ${wide ? "wide" : ""}`}><span>{label}</span>{children}</label>
);
const Progress = ({ progress }) => (progress?.percent === null || progress?.percent === undefined
  ? <span className="pmy-muted-line" title="No mandatory checklist items yet">Not configured</span>
  : (
    <span className="pmy-meter" title={`${progress.done} of ${progress.total} mandatory items`}>
      <span className="pmy-meter-bar"><span style={{ width: `${progress.percent}%` }} /></span>
      <span className="tfh-mono">{progress.percent}%</span>
    </span>
  ));
const dateTime = (iso) => (iso ? `${isoToDisplay(localDateStr(new Date(iso)))} ${new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "—");
// A DateField plus a time box, as one ISO instant in the browser's time zone.
const DateTimeField = ({ value, onChange, ariaLabel }) => {
  const d = value ? new Date(value) : null;
  const date = d ? localDateStr(d) : "";
  const time = d ? d.toTimeString().slice(0, 5) : "";
  const emit = (nd, nt) => onChange(nd ? new Date(`${nd}T${nt || "17:00"}`).toISOString() : null);
  return (
    <span style={{ display: "flex", gap: 6 }}>
      <DateField value={date} onChange={(v) => emit(v, time)} ariaLabel={ariaLabel} />
      <input type="time" className="tfh-input" style={{ width: 110 }} value={time} onChange={(e) => emit(date, e.target.value)} aria-label={`${ariaLabel} time`} />
    </span>
  );
};
const useLive = (events, load) => {
  useEffect(() => {
    const socket = getSocket();
    let t;
    const soon = () => { clearTimeout(t); t = setTimeout(load, 400); };
    events.forEach((e) => socket?.on(e, soon));
    return () => { clearTimeout(t); events.forEach((e) => socket?.off(e, soon)); };
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
};

/* ------------------------------------------------------------------ */
/* Register                                                             */
/* ------------------------------------------------------------------ */
export const TendersView = ({ workspaceId, users, viewer, onOpenProject }) => {
  const [data, setData] = useState(null);
  const [myItems, setMyItems] = useState([]);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState({ q: "", status: "open", type: "all", owner: "all" });

  const load = useCallback(async () => {
    try {
      const [list, mine] = await Promise.all([api.listTenders(workspaceId), api.myTenderItems(workspaceId)]);
      setData(list); setMyItems(mine.items); setError("");
    } catch (err) { setError(err.message); }
  }, [workspaceId]);
  useEffect(() => { load(); }, [load]);
  useLive(["notification:new"], load);

  const shown = useMemo(() => (data?.tenders || []).filter((t) => {
    // "Open" = still needs someone: awarded tenders stay until converted to a project.
    if (f.status === "open" && TENDER_CLOSED.has(t.status) && !(t.status === "awarded" && !t.projectId)) return false;
    if (f.status !== "open" && f.status !== "all" && t.status !== f.status) return false;
    if (f.type !== "all" && t.tenderType !== f.type) return false;
    if (f.owner !== "all" && t.ownerId !== f.owner) return false;
    const q = f.q.trim().toLowerCase();
    return !q || [t.code, t.title, t.clientAgency, t.referenceNo].some((v) => String(v || "").toLowerCase().includes(q));
  }), [data, f]);

  if (openId) {
    return <TenderDetail workspaceId={workspaceId} tenderId={openId} users={users} viewer={viewer} onBack={() => { setOpenId(null); load(); }} onOpenProject={onOpenProject} />;
  }
  if (error) return <div className="tfh-card pmy-error-card">{error}</div>;
  if (!data) return <div className="pmy-view-loading"><Spinner /></div>;
  const manage = data.canManage;

  return (
    <div className="tfh-fade-in pmy-page">
      <div className="pmy-page-head">
        <div>
          <div className="tfh-display pmy-page-title">Tenders</div>
          <div className="pmy-page-sub">{manage ? "Every tender Yangkhor is tracking, from identification to award." : "Tenders you're contributing to."}</div>
        </div>
        {manage && (
          <div style={{ display: "flex", gap: 8 }}>
            <button className="tfh-btn tfh-btn-ghost" onClick={() => api.downloadAuthorised(`/workspaces/${workspaceId}/tenders/export.csv`, "tender-register.csv").catch((e) => window.alert(e.message))}><Download size={14} /> Export</button>
            <button className="tfh-btn tfh-btn-accent" onClick={() => setCreating(true)}><Plus size={14} /> New tender</button>
          </div>
        )}
      </div>

      {creating && <NewTenderForm workspaceId={workspaceId} users={users} viewer={viewer} onCancel={() => setCreating(false)} onCreated={(t) => { setCreating(false); setOpenId(t.id); }} />}

      {myItems.length > 0 && (
        <section className="tfh-card pmy-section" aria-labelledby="my-tender-work">
          <h2 id="my-tender-work" className="pmy-section-title">My tender work</h2>
          <div className="pmy-list">
            {myItems.map((i) => (
              <button key={i.id} className="pmy-row-button" onClick={() => setOpenId(i.tenderId)}>
                <span className="tfh-mono pmy-code">{i.tenderCode}</span>
                <span style={{ flex: 1, minWidth: 0 }}><b>{i.title}</b> <span className="pmy-faint">· {i.tenderTitle}</span></span>
                <Pill meta={ITEM_STATUS[i.status]} />
                <span className={i.due && i.due < localDateStr() ? "pmy-overdue" : "pmy-faint"}>{i.due ? `Due ${isoToDisplay(i.due)}` : "No due date"}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="pmy-filters">
        <input className="tfh-input" placeholder="Search ID, title, client" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search tenders" />
        <select className="tfh-input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status">
          <option value="open">Open tenders</option>
          <option value="all">All statuses</option>
          {Object.entries(TENDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <select className="tfh-input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label="Type">
          <option value="all">All types</option>
          {Object.entries(TENDER_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {manage && (
          <select className="tfh-input" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} aria-label="Owner">
            <option value="all">All owners</option>
            {assignable(users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
      </div>

      <div className="tfh-card" style={{ overflowX: "auto" }}>
        {shown.length === 0 ? <div className="pmy-empty-state">{data.tenders.length ? "No tenders match these filters." : manage ? "No tenders yet. Register the first one with New tender." : "You haven't been given any tender work."}</div> : (
          <table className="pmy-pay-table pmy-clickable">
            <thead><tr><th>Tender</th><th>Client / agency</th><th>Owner</th><th>Status</th><th>Preparation</th><th>Pending</th><th>Next action</th><th>Closes</th></tr></thead>
            <tbody>
              {shown.map((t) => {
                const owner = memberById(users, t.ownerId);
                return (
                  <tr key={t.id} onClick={() => setOpenId(t.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpenId(t.id)}>
                    <td><div className="tfh-mono pmy-code">{t.code}</div><b>{t.title}</b><div className="pmy-faint">{TENDER_TYPES[t.tenderType]}</div></td>
                    <td>{t.clientAgency || "—"}</td>
                    <td>{owner ? <span className="pmy-person"><Avatar member={owner} size={20} />{owner.name.split(" ")[0]}</span> : "—"}</td>
                    <td><Pill meta={TENDER_STATUS[t.status]} />{t.projectId && <div className="pmy-faint">Project created</div>}{t.status === "awarded" && !t.projectId && <div className="pmy-warn-text">Handover pending</div>}</td>
                    <td><Progress progress={t.progress} /></td>
                    <td>{t.pendingItems}{t.overdueItems ? <span className="pmy-overdue"> · {t.overdueItems} overdue</span> : null}{t.blockedItems ? <span className="pmy-overdue"> · {t.blockedItems} blocked</span> : null}</td>
                    <td className="pmy-faint">{t.nextAction ? `${t.nextAction.title}${t.nextAction.due ? ` · ${isoToDisplay(t.nextAction.due)}` : ""}` : "—"}</td>
                    <td><div>{dateTime(t.closingAt)}</div>{t.daysRemaining !== null && <div className={t.daysRemaining <= 3 ? "pmy-overdue" : "pmy-faint"}>{countdown(t.daysRemaining)}</div>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {viewer.role === "admin" && <FinanceAccessPanel workspaceId={workspaceId} users={users} />}
    </div>
  );
};

const NewTenderForm = ({ workspaceId, users, viewer, onCancel, onCreated }) => {
  const [t, setT] = useState({ title: "", clientAgency: "", referenceNo: "", tenderType: "development", sourceUrl: "", publishedOn: "", closingAt: null, ownerId: viewer.id });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setT({ ...t, [k]: e?.target ? e.target.value : e });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { onCreated((await api.createTender(workspaceId, { ...t, publishedOn: t.publishedOn || null })).tender); }
    catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form className="tfh-card pmy-section pmy-form" onSubmit={submit} aria-label="New tender">
      <h2 className="pmy-section-title">New tender</h2>
      <div className="pmy-form-grid">
        <Field label="Title" wide><input autoFocus className="tfh-input" value={t.title} onChange={set("title")} maxLength={300} required /></Field>
        <Field label="Procuring client / agency"><input className="tfh-input" value={t.clientAgency} onChange={set("clientAgency")} /></Field>
        <Field label="Reference number"><input className="tfh-input" value={t.referenceNo} onChange={set("referenceNo")} /></Field>
        <Field label="Type"><select className="tfh-input" value={t.tenderType} onChange={set("tenderType")}>{Object.entries(TENDER_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Owner"><select className="tfh-input" value={t.ownerId} onChange={set("ownerId")}>{assignable(users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Published"><DateField value={t.publishedOn} onChange={set("publishedOn")} ariaLabel="Publication date" /></Field>
        <Field label="Closing date and time"><DateTimeField value={t.closingAt} onChange={set("closingAt")} ariaLabel="Closing date" /></Field>
        <Field label="Source / link" wide><input className="tfh-input" value={t.sourceUrl} onChange={set("sourceUrl")} placeholder="e-GP notice or newspaper link" /></Field>
      </div>
      {error && <div className="pmy-form-warn" role="alert">{error}</div>}
      <div className="pmy-form-actions"><button type="button" className="tfh-btn tfh-btn-ghost" onClick={onCancel}>Cancel</button><button className="tfh-btn tfh-btn-accent" disabled={busy || !t.title.trim()}>{busy ? "Saving…" : "Register tender"}</button></div>
    </form>
  );
};

// Admin: who may see tender amounts and financial documents (§7.1).
const FinanceAccessPanel = ({ workspaceId, users }) => {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(() => Object.fromEntries(users.map((u) => [u.id, Boolean(u.tenderFinance)])));
  const toggle = async (u) => {
    const next = !state[u.id];
    setState((s) => ({ ...s, [u.id]: next }));
    try { await api.setTenderFinanceAccess(workspaceId, u.id, next); } catch (err) { setState((s) => ({ ...s, [u.id]: !next })); window.alert(err.message); }
  };
  const eligible = users.filter((u) => !["executive", "accounts"].includes(u.role));
  return (
    <section className="tfh-card pmy-section">
      <button className="tfh-btn tfh-btn-ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}><Lock size={13} /> Who can see tender amounts</button>
      {open && (
        <div className="pmy-list" style={{ marginTop: 10 }}>
          <div className="pmy-faint">CEO/CTO and Accounts always can. Anyone else needs this permission; being an admin doesn't grant it.</div>
          {eligible.map((u) => (
            <label key={u.id} className="pmy-check-row"><input type="checkbox" checked={state[u.id]} onChange={() => toggle(u)} /> <Avatar member={u} size={20} /> {u.name} <span className="pmy-faint">· {u.title || u.role}</span></label>
          ))}
        </div>
      )}
    </section>
  );
};

/* ------------------------------------------------------------------ */
/* One tender                                                           */
/* ------------------------------------------------------------------ */
const TenderDetail = ({ workspaceId, tenderId, users, viewer, onBack, onOpenProject }) => {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("checklist");
  const load = useCallback(async () => {
    try { setD(await api.getTender(workspaceId, tenderId)); setError(""); } catch (err) { setError(err.message); }
  }, [workspaceId, tenderId]);
  useEffect(() => { load(); }, [load]);
  useLive(["notification:new"], load);

  if (error) return <div className="tfh-card pmy-error-card">{error} <button className="tfh-btn tfh-btn-ghost" onClick={onBack}>Back</button></div>;
  if (!d) return <div className="pmy-view-loading"><Spinner /></div>;
  const t = d.tender;
  const { manage, finance } = d.access;
  const save = async (body) => { const r = await api.updateTender(workspaceId, t.id, body); await load(); return r; };
  const tabs = [["checklist", `Checklist (${d.items.length})`], ["details", "Details"], ["documents", `Documents (${d.documents.length})`],
    ...(t.status === "awarded" || t.handoverTo ? [["handover", "Award & handover"]] : []), ...(manage ? [["history", "History"]] : [])];

  return (
    <div className="tfh-fade-in pmy-page">
      <button className="tfh-btn tfh-btn-ghost" onClick={onBack} style={{ alignSelf: "flex-start" }}><ArrowLeft size={14} /> All tenders</button>
      <div className="tfh-card pmy-section pmy-tender-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="tfh-mono pmy-code">{t.code}{t.referenceNo && ` · ${t.referenceNo}`}</div>
          <div className="tfh-display" style={{ fontSize: 22, fontWeight: 600 }}>{t.title}</div>
          <div className="pmy-faint">{t.clientAgency || "No client recorded"} · {TENDER_TYPES[t.tenderType]}</div>
        </div>
        <div className="pmy-tender-facts">
          <div><span>Status</span><Pill meta={TENDER_STATUS[t.status]} /></div>
          <div><span>Preparation</span><Progress progress={t.progress} /></div>
          <div><span>Closes</span><b>{dateTime(t.closingAt)}</b>{t.daysRemaining !== null && <em className={t.daysRemaining <= 3 ? "pmy-overdue" : ""}>{countdown(t.daysRemaining)}</em>}
            {t.originalClosingAt && t.closingAt && new Date(t.originalClosingAt).getTime() !== new Date(t.closingAt).getTime() && <em className="pmy-faint">Originally {dateTime(t.originalClosingAt)}</em>}</div>
          <div><span>Pending</span><b>{t.pendingItems}</b>{t.overdueItems > 0 && <em className="pmy-overdue">{t.overdueItems} overdue</em>}</div>
        </div>
      </div>
      {manage && <StatusChanger tender={t} onSave={save} />}

      <div className="pmy-tabs" role="tablist">
        {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === "checklist" && <Checklist workspaceId={workspaceId} tender={t} items={d.items} users={users} viewer={viewer} manage={manage} finance={finance} onChange={load} />}
      {tab === "details" && <TenderDetails tender={t} users={users} manage={manage} finance={finance} onSave={save} />}
      {tab === "documents" && <Documents workspaceId={workspaceId} tender={t} documents={d.documents} manage={manage} finance={finance} onChange={load} />}
      {tab === "handover" && <Handover workspaceId={workspaceId} tender={t} users={users} viewer={viewer} manage={manage} onChange={load} onOpenProject={onOpenProject} />}
      {tab === "history" && (
        <section className="tfh-card pmy-section">
          {d.events.length === 0 ? <div className="pmy-empty-state">No history yet.</div> : d.events.map((e) => (
            <div key={e.id} className="pmy-event"><span className="pmy-faint tfh-mono">{new Date(e.createdAt).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span><span>{e.message}</span><span className="pmy-faint">{e.actorName}</span></div>
          ))}
        </section>
      )}
    </div>
  );
};

// Moving a tender on, with what each step needs (§7.2): a reason for the
// exception outcomes, the reviewer before Ready, evidence and the actual
// time for Submitted, the result date and award reference for Awarded.
const StatusChanger = ({ tender: t, onSave }) => {
  const [next, setNext] = useState("");
  const [x, setX] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setNext(""); setX({}); setError(""); }, [t.status]);
  if (t.projectId) return null;
  const set = (k) => (e) => setX({ ...x, [k]: e?.target ? e.target.value : e });
  const go = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    const body = { status: next };
    if (["in_preparation", "internal_review", "ready", ...AFTER_SUBMISSION].includes(next) && t.bidDecision !== "bid") Object.assign(body, { bidDecision: "bid", decisionApprover: x.decisionApprover || "", decisionOn: x.decisionOn || localDateStr() });
    if (NEEDS_REASON.has(next)) body.outcomeReason = x.reason || "";
    if (next === "no_bid") Object.assign(body, { bidDecision: "no_bid", decisionReason: x.reason || "", decisionApprover: x.decisionApprover || "" });
    if (next === "ready") body.reviewBy = x.reviewBy ?? t.reviewBy;
    if (AFTER_SUBMISSION.has(next) && !t.submittedAt) Object.assign(body, { submittedAt: x.submittedAt || null, submissionMethod: x.submissionMethod || "", submissionEvidence: x.submissionEvidence || "" });
    if (["awarded", "unsuccessful"].includes(next)) body.resultOn = x.resultOn || null;
    if (next === "awarded") body.awardRef = x.awardRef || "";
    try { await onSave(body); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const needsBid = ["in_preparation", "internal_review", "ready", ...AFTER_SUBMISSION].includes(next) && t.bidDecision !== "bid";
  return (
    <form className="tfh-card pmy-section pmy-status-changer" onSubmit={go}>
      <div className="pmy-filters">
        <span className="pmy-faint">Move to</span>
        <select className="tfh-input" value={next} onChange={(e) => { setNext(e.target.value); setError(""); }} aria-label="Next status">
          <option value="">Choose a status…</option>
          {Object.entries(TENDER_STATUS).filter(([k]) => k !== t.status).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {next && <button className="tfh-btn tfh-btn-accent" disabled={busy}>{busy ? "Saving…" : "Update status"}</button>}
      </div>
      {next && (
        <div className="pmy-form-grid" style={{ marginTop: 10 }}>
          {needsBid && <><Field label="Bid decision approved by"><input className="tfh-input" value={x.decisionApprover || ""} onChange={set("decisionApprover")} placeholder="e.g. CEO" /></Field><Field label="Decision date"><DateField value={x.decisionOn || localDateStr()} onChange={set("decisionOn")} ariaLabel="Decision date" /></Field></>}
          {NEEDS_REASON.has(next) && <Field label="Reason (required)" wide><input className="tfh-input" value={x.reason || ""} onChange={set("reason")} /></Field>}
          {next === "no_bid" && <Field label="Decided by"><input className="tfh-input" value={x.decisionApprover || ""} onChange={set("decisionApprover")} /></Field>}
          {next === "ready" && <Field label="Reviewed and authorised by (required)"><input className="tfh-input" value={x.reviewBy ?? t.reviewBy ?? ""} onChange={set("reviewBy")} /></Field>}
          {AFTER_SUBMISSION.has(next) && !t.submittedAt && <>
            <Field label="Actual submission (required)"><DateTimeField value={x.submittedAt || null} onChange={set("submittedAt")} ariaLabel="Submission date" /></Field>
            <Field label="Method"><input className="tfh-input" value={x.submissionMethod || ""} onChange={set("submissionMethod")} placeholder="e-GP, hand delivery…" /></Field>
            <Field label="Acknowledgement / evidence (required)" wide><input className="tfh-input" value={x.submissionEvidence || ""} onChange={set("submissionEvidence")} placeholder="Receipt number or reference" /></Field>
          </>}
          {["awarded", "unsuccessful"].includes(next) && <Field label="Result date (required)"><DateField value={x.resultOn || ""} onChange={set("resultOn")} ariaLabel="Result date" /></Field>}
          {next === "awarded" && <Field label="Award / LOI reference (required)"><input className="tfh-input" value={x.awardRef || ""} onChange={set("awardRef")} /></Field>}
        </div>
      )}
      {error && <div className="pmy-form-warn" role="alert">{error}</div>}
    </form>
  );
};

const TenderDetails = ({ tender: t, users, manage, finance, onSave }) => {
  const [v, setV] = useState(t);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { setV(t); setReason(""); }, [t]);
  const set = (k) => (e) => setV({ ...v, [k]: e?.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e });
  const deadlineMoved = (v.closingAt ? new Date(v.closingAt).getTime() : null) !== (t.closingAt ? new Date(t.closingAt).getTime() : null);
  const keys = ["title", "clientAgency", "referenceNo", "tenderType", "sourceUrl", "publishedOn", "ownerId", "eligibilityCriteria", "eligibilityFindings",
    "decisionApprover", "decisionOn", "decisionReason", "reviewBy", "reviewRef", "submissionMethod", "submissionEvidence", "acknowledgement", "awardRef", "outcomeReason"];
  const fin = ["currency", "estimatedValue", "quotedAmount", "bidSecurityRequired", "bidSecurityAmount", "bidSecurityValidUntil", "bidSecurityStatus"];
  const submit = async (e) => {
    e.preventDefault();
    const body = {};
    for (const k of [...keys, ...(finance ? fin : [])]) if (v[k] !== t[k]) body[k] = v[k] === "" && /On$|Until$/.test(k) ? null : v[k];
    if (deadlineMoved) { body.closingAt = v.closingAt; body.deadlineReason = reason; }
    if (!Object.keys(body).length) return;
    setBusy(true); setMsg("");
    try { await onSave(body); setMsg("Saved"); } catch (err) { setMsg(err.message); } finally { setBusy(false); }
  };
  const ro = !manage;
  const money = (k) => <input className="tfh-input tfh-mono" inputMode="decimal" disabled={ro} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value === "" ? null : e.target.value })} />;
  return (
    <form className="tfh-card pmy-section pmy-form" onSubmit={submit}>
      <h3 className="pmy-subhead">Identification</h3>
      <div className="pmy-form-grid">
        <Field label="Title" wide><input className="tfh-input" disabled={ro} value={v.title} onChange={set("title")} /></Field>
        <Field label="Client / agency"><input className="tfh-input" disabled={ro} value={v.clientAgency} onChange={set("clientAgency")} /></Field>
        <Field label="Reference number"><input className="tfh-input" disabled={ro} value={v.referenceNo} onChange={set("referenceNo")} /></Field>
        <Field label="Type"><select className="tfh-input" disabled={ro} value={v.tenderType} onChange={set("tenderType")}>{Object.entries(TENDER_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Published"><DateField value={v.publishedOn || ""} disabled={ro} onChange={set("publishedOn")} ariaLabel="Publication date" /></Field>
        <Field label="Closing date and time"><DateTimeField value={v.closingAt} onChange={ro ? () => {} : set("closingAt")} ariaLabel="Closing date" /></Field>
        {deadlineMoved && t.closingAt && <Field label="Why the deadline changed (required)" wide><input className="tfh-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Addendum No. 2" /></Field>}
        <Field label="Source / link" wide><input className="tfh-input" disabled={ro} value={v.sourceUrl} onChange={set("sourceUrl")} /></Field>
      </div>
      <h3 className="pmy-subhead">Ownership and decision</h3>
      <div className="pmy-form-grid">
        <Field label="Procurement owner"><select className="tfh-input" disabled={ro} value={v.ownerId || ""} onChange={set("ownerId")}>{assignable(users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Bid decision"><input className="tfh-input" disabled value={{ pending: "Pending", bid: "Bid", no_bid: "No-bid" }[t.bidDecision]} /></Field>
        <Field label="Approved by"><input className="tfh-input" disabled={ro} value={v.decisionApprover} onChange={set("decisionApprover")} /></Field>
        <Field label="Decision date"><DateField value={v.decisionOn || ""} disabled={ro} onChange={set("decisionOn")} ariaLabel="Decision date" /></Field>
        <Field label="Eligibility criteria" wide><textarea className="tfh-input" rows={2} disabled={ro} value={v.eligibilityCriteria} onChange={set("eligibilityCriteria")} /></Field>
        <Field label="Eligibility findings" wide><textarea className="tfh-input" rows={2} disabled={ro} value={v.eligibilityFindings} onChange={set("eligibilityFindings")} /></Field>
        <Field label="Decision reason" wide><input className="tfh-input" disabled={ro} value={v.decisionReason} onChange={set("decisionReason")} /></Field>
        <Field label="Reviewed / authorised by"><input className="tfh-input" disabled={ro} value={v.reviewBy} onChange={set("reviewBy")} /></Field>
        <Field label="Review reference"><input className="tfh-input" disabled={ro} value={v.reviewRef} onChange={set("reviewRef")} /></Field>
      </div>
      <h3 className="pmy-subhead">Commercial {finance ? "" : <span className="pmy-faint"><Lock size={11} /> restricted</span>}</h3>
      {finance ? (
        <div className="pmy-form-grid">
          <Field label="Currency"><input className="tfh-input" disabled={ro} value={v.currency} maxLength={3} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase() })} /></Field>
          <Field label="Estimated value">{money("estimatedValue")}</Field>
          <Field label="Quoted amount">{money("quotedAmount")}</Field>
          <Field label="Bid security required"><input type="checkbox" disabled={ro} checked={Boolean(v.bidSecurityRequired)} onChange={set("bidSecurityRequired")} /></Field>
          {v.bidSecurityRequired && <>
            <Field label="Bid security / EMD">{money("bidSecurityAmount")}</Field>
            <Field label="Valid until"><DateField value={v.bidSecurityValidUntil || ""} disabled={ro} onChange={set("bidSecurityValidUntil")} ariaLabel="Bid security validity" /></Field>
            <Field label="Bid security status"><select className="tfh-input" disabled={ro} value={v.bidSecurityStatus} onChange={set("bidSecurityStatus")}>{Object.entries(BID_SECURITY_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          </>}
          {t.quotedAmount != null && <div className="pmy-faint">Quoted: {fmtMoney(t.quotedAmount, t.currency)}</div>}
        </div>
      ) : <div className="pmy-faint">Amounts and bid security are visible to CEO/CTO, Accounts and people an admin has authorised.</div>}
      <h3 className="pmy-subhead">Submission and outcome</h3>
      <div className="pmy-form-grid">
        <Field label="Submitted"><input className="tfh-input" disabled value={dateTime(t.submittedAt)} /></Field>
        <Field label="Method"><input className="tfh-input" disabled={ro} value={v.submissionMethod} onChange={set("submissionMethod")} /></Field>
        <Field label="Evidence" wide><input className="tfh-input" disabled={ro} value={v.submissionEvidence} onChange={set("submissionEvidence")} /></Field>
        <Field label="Clarifications / acknowledgement" wide><textarea className="tfh-input" rows={2} disabled={ro} value={v.acknowledgement} onChange={set("acknowledgement")} /></Field>
        <Field label="Result date"><input className="tfh-input" disabled value={t.resultOn ? isoToDisplay(t.resultOn) : "—"} /></Field>
        <Field label="Award / LOI reference"><input className="tfh-input" disabled={ro} value={v.awardRef} onChange={set("awardRef")} /></Field>
        <Field label="Outcome reason" wide><input className="tfh-input" disabled={ro} value={v.outcomeReason} onChange={set("outcomeReason")} /></Field>
      </div>
      {manage && <div className="pmy-form-actions">{msg && <span className={msg === "Saved" ? "pmy-faint" : "pmy-form-warn"} role="status">{msg}</span>}<button className="tfh-btn tfh-btn-accent" disabled={busy}>{busy ? "Saving…" : "Save details"}</button></div>}
    </form>
  );
};

// Checklist with one level of sub-items. Procurement shapes it; each owner
// moves their own item and adds evidence.
const Checklist = ({ workspaceId, tender, items, users, viewer, manage, finance, onChange }) => {
  const [adding, setAdding] = useState(null); // null | "root" | parentId
  const [draft, setDraft] = useState({ title: "", ownerId: "", due: "", mandatory: true, financial: false });
  const [error, setError] = useState("");
  const top = items.filter((i) => !i.parentId);
  const kids = (id) => items.filter((i) => i.parentId === id);
  const closed = TENDER_CLOSED.has(tender.status);
  const act = async (fn) => { setError(""); try { await fn(); await onChange(); } catch (err) { setError(err.message); } };
  const add = (parentId) => act(async () => {
    await api.addTenderItem(workspaceId, tender.id, { ...draft, parentId: parentId === "root" ? null : parentId, ownerId: draft.ownerId || null, due: draft.due || null });
    setDraft({ title: "", ownerId: "", due: "", mandatory: true, financial: false }); setAdding(null);
  });
  const update = (item, body) => act(() => api.updateTenderItem(workspaceId, tender.id, item.id, body));
  const row = (i, depth) => {
    const owner = memberById(users, i.ownerId);
    const mine = i.ownerId === viewer.id;
    const editable = manage || mine;
    return (
      <div key={i.id} className={`pmy-check-item ${depth ? "sub" : ""} ${i.notApplicable ? "na" : ""}`}>
        <div className="pmy-check-main">
          <select className="tfh-input pmy-item-status" value={i.status} disabled={!editable || i.notApplicable || (closed && !manage) || kids(i.id).length > 0 && !manage}
            onChange={(e) => update(i, { status: e.target.value })} aria-label={`Status of ${i.title}`} style={{ color: ITEM_STATUS[i.status].color }}>
            {Object.entries(ITEM_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="pmy-check-title">{i.title}
              {!i.mandatory && <span className="pmy-tag">Optional</span>}
              {i.financial && <span className="pmy-tag"><Lock size={10} /> Financial</span>}
              {i.notApplicable && <span className="pmy-tag">Not applicable: {i.naReason}</span>}
            </div>
            <div className="pmy-faint">
              {owner ? owner.name : "Unassigned"}{i.due && <span className={i.status !== "done" && i.due < localDateStr() ? "pmy-overdue" : ""}> · due {isoToDisplay(i.due)}</span>}
              {i.restricted ? " · details restricted" : i.evidence ? ` · evidence: ${i.evidence}` : ""}
            </div>
          </div>
          {manage && (
            <span className="pmy-check-tools">
              <select className="tfh-input" value={i.ownerId || ""} onChange={(e) => update(i, { ownerId: e.target.value || null })} aria-label={`Owner of ${i.title}`}>
                <option value="">Unassigned</option>{assignable(users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => { const r = i.notApplicable ? "" : window.prompt("Why doesn't this item apply?"); if (i.notApplicable || r) update(i, { notApplicable: !i.notApplicable, naReason: r || "" }); }}>{i.notApplicable ? "Applies" : "N/A"}</button>
              {!depth && <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => setAdding(i.id)} aria-label={`Add sub-item to ${i.title}`}><Plus size={13} /></button>}
              <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => window.confirm(`Remove "${i.title}"${kids(i.id).length ? " and its sub-items" : ""}?`) && act(() => api.deleteTenderItem(workspaceId, tender.id, i.id))} aria-label={`Remove ${i.title}`}><Trash2 size={13} /></button>
            </span>
          )}
          {!manage && mine && !i.restricted && (
            <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => { const ev = window.prompt("Evidence or link for this item", i.evidence || ""); if (ev !== null) update(i, { evidence: ev }); }}>Evidence</button>
          )}
        </div>
        {kids(i.id).map((k) => row(k, 1))}
        {adding === i.id && <AddItem draft={draft} setDraft={setDraft} users={users} finance={finance} onAdd={() => add(i.id)} onCancel={() => setAdding(null)} sub />}
      </div>
    );
  };
  return (
    <section className="tfh-card pmy-section">
      <div className="pmy-faint" style={{ marginBottom: 8 }}>Progress counts mandatory items without sub-items (a parent's progress comes from its sub-items). Optional and not-applicable items don't count.</div>
      {top.length === 0 && <div className="pmy-empty-state">No checklist yet.{manage ? " Add the mandatory items: technical proposal, CVs, certificates, financial proposal, bid security…" : ""}</div>}
      {top.map((i) => row(i, 0))}
      {error && <div className="pmy-form-warn" role="alert">{error}</div>}
      {manage && (adding === "root"
        ? <AddItem draft={draft} setDraft={setDraft} users={users} finance={finance} onAdd={() => add("root")} onCancel={() => setAdding(null)} />
        : <button className="tfh-btn tfh-btn-ghost" style={{ marginTop: 8 }} onClick={() => setAdding("root")}><Plus size={14} /> Add item</button>)}
    </section>
  );
};
const AddItem = ({ draft, setDraft, users, onAdd, onCancel, sub }) => (
  <form className={`pmy-add-item ${sub ? "sub" : ""}`} onSubmit={(e) => { e.preventDefault(); if (draft.title.trim()) onAdd(); }}>
    <input autoFocus className="tfh-input" placeholder={sub ? "Sub-item" : "Checklist item, e.g. Technical proposal"} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="Item title" />
    <select className="tfh-input" value={draft.ownerId} onChange={(e) => setDraft({ ...draft, ownerId: e.target.value })} aria-label="Owner"><option value="">Owner…</option>{assignable(users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
    <DateField value={draft.due} onChange={(v) => setDraft({ ...draft, due: v })} ariaLabel="Due date" />
    <label className="pmy-check-row"><input type="checkbox" checked={draft.mandatory} onChange={(e) => setDraft({ ...draft, mandatory: e.target.checked })} /> Mandatory</label>
    <label className="pmy-check-row"><input type="checkbox" checked={draft.financial} onChange={(e) => setDraft({ ...draft, financial: e.target.checked })} /> Financial</label>
    <button className="tfh-btn tfh-btn-accent" disabled={!draft.title.trim()}>Add</button>
    <button type="button" className="tfh-btn tfh-btn-ghost" onClick={onCancel}>Cancel</button>
  </form>
);

const Documents = ({ workspaceId, tender, documents, manage, finance, onChange }) => {
  const [d, setD] = useState({ category: "tor_rfp", title: "", url: "", file: null, expiresOn: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const upload = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { await api.addTenderDocument(workspaceId, tender.id, { ...d, title: d.title || d.file?.name || "" }); setD({ category: d.category, title: "", url: "", file: null, expiresOn: "" }); e.target.reset(); await onChange(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const groups = Object.keys(DOC_CATEGORIES).map((c) => [c, documents.filter((x) => x.category === c)]).filter(([, l]) => l.length);
  return (
    <section className="tfh-card pmy-section">
      {groups.length === 0 && <div className="pmy-empty-state">No documents yet.</div>}
      {groups.map(([c, list]) => (
        <div key={c} style={{ marginBottom: 12 }}>
          <h3 className="pmy-subhead">{DOC_CATEGORIES[c]}{FINANCIAL_DOC_CATEGORIES.has(c) && <span className="pmy-tag"><Lock size={10} /> Financial</span>}</h3>
          {list.map((x) => (
            <div key={x.id} className="pmy-doc-row">
              <span style={{ flex: 1, minWidth: 0 }}><b>{x.title}</b> <span className="pmy-tag">v{x.version}</span>{x.expiresOn && <span className={x.expiresOn < localDateStr() ? "pmy-overdue" : "pmy-faint"}> · expires {isoToDisplay(x.expiresOn)}</span>}</span>
              {x.hasFile && <button className="tfh-btn tfh-btn-ghost" onClick={() => api.downloadAuthorised(`/workspaces/${workspaceId}/tenders/${tender.id}/documents/${x.id}/file`, x.originalName || x.title).catch((err) => window.alert(err.message))}><Download size={13} /> {x.originalName}</button>}
              {x.url && <a className="tfh-btn tfh-btn-ghost" href={x.url} target="_blank" rel="noreferrer noopener"><Link2 size={13} /> Open link</a>}
              {manage && <button className="tfh-btn tfh-btn-ghost" onClick={() => window.confirm(`Remove ${x.title} v${x.version}?`) && api.deleteTenderDocument(workspaceId, tender.id, x.id).then(onChange).catch((err) => window.alert(err.message))} aria-label={`Remove ${x.title}`}><Trash2 size={13} /></button>}
            </div>
          ))}
        </div>
      ))}
      {manage && (
        <form className="pmy-add-item" onSubmit={upload} aria-label="Add document">
          <select className="tfh-input" value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })} aria-label="Category">
            {Object.entries(DOC_CATEGORIES).filter(([k]) => finance || !FINANCIAL_DOC_CATEGORIES.has(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input className="tfh-input" placeholder="Title (same title = new version)" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} aria-label="Document title" />
          <input type="file" className="tfh-input" onChange={(e) => setD({ ...d, file: e.target.files?.[0] || null })} aria-label="File" />
          <input className="tfh-input" placeholder="…or a link" value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })} aria-label="Link" />
          {["certificate", "bid_security", "cv", "eligibility"].includes(d.category) && <DateField value={d.expiresOn} onChange={(v) => setD({ ...d, expiresOn: v })} ariaLabel="Expiry date" />}
          <button className="tfh-btn tfh-btn-accent" disabled={busy || (!d.file && !d.url)}><FileUp size={13} /> {busy ? "Adding…" : "Add"}</button>
        </form>
      )}
      {error && <div className="pmy-form-warn" role="alert">{error}</div>}
    </section>
  );
};

const Handover = ({ workspaceId, tender: t, users, viewer, manage, onChange, onOpenProject }) => {
  const pms = users.filter((u) => ["pm", "admin"].includes(u.role));
  const [to, setTo] = useState(t.handoverTo || "");
  const [notes, setNotes] = useState(t.handoverNotes || "");
  const [p, setP] = useState({ name: t.title, startDate: "", deadline: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn) => { setBusy(true); setError(""); try { await fn(); await onChange(); } catch (err) { setError(err.message); } finally { setBusy(false); } };
  const handoverTo = memberById(users, t.handoverTo);
  const canConvert = !t.projectId && t.handoverTo && (t.handoverTo === viewer.id || viewer.role === "admin");
  return (
    <section className="tfh-card pmy-section pmy-form">
      {t.projectId ? (
        <div>Converted to the project <b>{t.projectName}</b>. <button className="tfh-btn tfh-btn-ghost" onClick={() => onOpenProject?.(t.projectId)}>Open project</button></div>
      ) : t.status !== "awarded" ? <div className="pmy-faint">Handover becomes available once the tender is Awarded.</div> : null}
      {!t.projectId && t.status === "awarded" && manage && (
        <>
          <h3 className="pmy-subhead">Hand over to the BDM / PM</h3>
          <div className="pmy-form-grid">
            <Field label="Hand over to"><select className="tfh-input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{pms.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? ` · ${u.title}` : ""}</option>)}</select></Field>
            <Field label="Handover notes (award notice, ToR, proposal, deliverables, outstanding conditions)" wide><textarea className="tfh-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
          <div className="pmy-form-actions"><button className="tfh-btn tfh-btn-accent" disabled={busy || !to} onClick={() => run(() => api.handoverTender(workspaceId, t.id, { handoverTo: to, notes }))}>{t.handoverTo ? "Update handover" : "Hand over"}</button></div>
        </>
      )}
      {!t.projectId && handoverTo && <div className="pmy-faint">Handed over to {handoverTo.name}{t.handoverAt ? ` on ${isoToDisplay(localDateStr(new Date(t.handoverAt)))}` : ""}.</div>}
      {canConvert && (
        <>
          <h3 className="pmy-subhead">Create the project</h3>
          <div className="pmy-form-grid">
            <Field label="Project name" wide><input className="tfh-input" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
            <Field label="Start"><DateField value={p.startDate} onChange={(v) => setP({ ...p, startDate: v })} ariaLabel="Project start" /></Field>
            <Field label="Target end"><DateField value={p.deadline} onChange={(v) => setP({ ...p, deadline: v })} ariaLabel="Project target end" /></Field>
          </div>
          <div className="pmy-faint">The client, contract (award) reference and type come from the tender, and you become its PM. A tender becomes one project only.</div>
          <div className="pmy-form-actions"><button className="tfh-btn tfh-btn-accent" disabled={busy || !p.name.trim()} onClick={() => run(() => api.convertTender(workspaceId, t.id, { ...p, startDate: p.startDate || null, deadline: p.deadline || null }))}>{busy ? "Creating…" : "Create project"}</button></div>
        </>
      )}
      {error && <div className="pmy-form-warn" role="alert">{error}</div>}
    </section>
  );
};
