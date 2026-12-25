// Payments.
import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { api } from "../api.js";
import { seesFinance } from "../roles.js";
import { getSocket } from "../socket.js";
import { isoToDisplay, localDateStr } from "../lib/dates.js";
import { fmtMoney, sum } from "../lib/money.js";
import { DateField } from "../components/DateField.jsx";
import { Spinner } from "../components/common.jsx";
import { PAYMENT_STATUS, PaymentStatus } from "../components/PaymentStatus.jsx";

/* ------------------------------------------------------------------ */
/* Payments — Accounts maintains; CEO/CTO read; PM/BA see status only    */
/* ------------------------------------------------------------------ */
const EMPTY_PAYMENT = { title: "", deliverable: "", dueDate: "", amount: "", invoiceNo: "", invoicedOn: "" };

const PaymentForm = ({ initial, submitLabel, onSubmit, onCancel }) => {
  const [form, setForm] = useState({ ...EMPTY_PAYMENT, ...initial, amount: initial?.amount != null ? String(initial.amount) : "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await onSubmit({ ...form, amount: Number(form.amount), dueDate: form.dueDate || null, invoicedOn: form.invoicedOn || null });
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="pmy-inline-form">
      <input className="tfh-input" placeholder="Milestone, e.g. UAT sign-off" value={form.title} onChange={set("title")} required style={{ minWidth: 180 }} aria-label="Payment milestone name" />
      <input className="tfh-input" placeholder="Related deliverable" value={form.deliverable} onChange={set("deliverable")} aria-label="Related deliverable" />
      <input className="tfh-input" type="number" min="0" step="0.01" placeholder="Amount" value={form.amount} onChange={set("amount")} required style={{ width: 120 }} aria-label="Amount" />
      <DateField value={form.dueDate} onChange={(v) => setForm((f) => ({ ...f, dueDate: v }))} ariaLabel="Due date" style={{ width: 140 }} />
      <input className="tfh-input" placeholder="Invoice no." value={form.invoiceNo} onChange={set("invoiceNo")} style={{ width: 110 }} aria-label="Invoice number" />
      <DateField value={form.invoicedOn} onChange={(v) => setForm((f) => ({ ...f, invoicedOn: v }))} ariaLabel="Invoice date" style={{ width: 140 }} />
      <button className="tfh-btn tfh-btn-accent pmy-btn-sm" disabled={busy || !form.title.trim() || form.amount === ""}>{busy ? "Saving…" : submitLabel}</button>
      <button type="button" className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={onCancel}>Cancel</button>
      {error && <div style={{ width: "100%", fontSize: 12, color: "var(--pri-high)" }}>{error}</div>}
      <div style={{ width: "100%", fontSize: 11, color: "var(--text-faint)" }}>Dates: due date, then invoice date (leave blank until invoiced).</div>
    </form>
  );
};

// `prefill` = amount to start the receipt form with (the full balance when
// Accounts picks "Paid" from the status menu).
const ReceiptsPanel = ({ workspaceId, milestone, canEdit, onChanged, prefill }) => {
  const [receipts, setReceipts] = useState(null);
  const [form, setForm] = useState({ amount: prefill ? String(prefill) : "", receivedOn: localDateStr(), reference: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getReceipts(workspaceId, milestone.id).then((r) => setReceipts(r.receipts)).catch((e) => setError(e.message));
  }, [workspaceId, milestone.id, milestone.received]);
  const outstanding = Math.max(milestone.amount - milestone.received, 0);
  const add = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await api.addReceipt(workspaceId, milestone.id, { amount: Number(form.amount), receivedOn: form.receivedOn, reference: form.reference });
      setReceipts(res.receipts); setForm({ amount: "", receivedOn: localDateStr(), reference: "" }); onChanged();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  const remove = async (id) => {
    try { const res = await api.deleteReceipt(workspaceId, id); setReceipts(res.receipts); onChanged(); }
    catch (err) { setError(err.message); }
  };
  return (
    <div className="pmy-inline-form" style={{ display: "block" }}>
      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Verified receipts</div>
      {receipts === null ? <Spinner size={14} /> : receipts.length === 0 ? (
        <div className="pmy-muted-line">Nothing received yet.</div>
      ) : (
        <table className="pmy-pay-table" style={{ marginBottom: 8 }}>
          <tbody>
            {receipts.map((r) => (
              <tr key={r.id}>
                <td>{isoToDisplay(r.receivedOn)}</td>
                <td>{r.reference || "—"}</td>
                <td style={{ color: "var(--text-faint)" }}>{r.verifiedByName ? `verified by ${r.verifiedByName}` : ""}</td>
                <td className="num">{fmtMoney(r.amount, milestone.currency)}</td>
                {canEdit && <td style={{ width: 30 }}><button className="tfh-btn tfh-btn-ghost" style={{ padding: 3 }} onClick={() => remove(r.id)} aria-label="Delete receipt" title="Delete (to correct a mistake)"><Trash2 size={12} /></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canEdit && outstanding > 0 && (
        <form onSubmit={add} style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <input className="tfh-input" type="number" min="0.01" step="0.01" max={outstanding} autoFocus={Boolean(prefill !== undefined)} placeholder={`Up to ${Math.round(outstanding).toLocaleString("en-IN")}`} value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} required style={{ width: 140 }} aria-label="Amount received" />
          <DateField value={form.receivedOn} max={localDateStr()} onChange={(v) => setForm((f) => ({ ...f, receivedOn: v }))} ariaLabel="Date received" style={{ width: 140 }} />
          <input className="tfh-input" placeholder="Reference (cheque, transfer…)" value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} aria-label="Reference" />
          <button className="tfh-btn tfh-btn-accent pmy-btn-sm" disabled={busy || !form.amount || !form.receivedOn}>{busy ? "Saving…" : "Record receipt"}</button>
        </form>
      )}
      {canEdit && outstanding > 0 && (
        <div style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 6 }}>
          Recording the full {fmtMoney(outstanding, milestone.currency)} marks it Paid; less marks it Partially Paid.
        </div>
      )}
      {error && <div style={{ fontSize: 12, color: "var(--pri-high)", marginTop: 6 }}>{error}</div>}
    </div>
  );
};

// Accounts' status menu. Each choice does the real step behind that status
// rather than overwriting it, so "Paid" always means money was received.
const PaymentStatusMenu = ({ m, onChoose }) => (
  <span style={{ display: "inline-flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
    <select
      className="pmy-pay-status" value={m.status} onChange={(e) => onChoose(m, e.target.value)}
      style={{ color: PAYMENT_STATUS[m.status]?.color, borderColor: PAYMENT_STATUS[m.status]?.color }}
      aria-label={`Payment status of ${m.title}`}
    >
      {Object.entries(PAYMENT_STATUS).map(([id, meta]) => <option key={id} value={id}>{meta.label}</option>)}
    </select>
    {m.overdue && <span className="pmy-pill" style={{ color: "var(--pri-high)" }}>Overdue</span>}
  </span>
);

const ContractEditor = ({ workspaceId, contract, onSaved }) => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(contract.contractValue ?? "");
  const [currency, setCurrency] = useState(contract.currency || "BTN");
  const [error, setError] = useState("");
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.setContract(workspaceId, contract.id, { contractValue: value === "" ? null : Number(value), currency: currency.toUpperCase() });
      setEditing(false); setError(""); onSaved();
    } catch (err) { setError(err.message); }
  };
  if (!editing) return <button className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setEditing(true)}><Pencil size={12} /> Contract value</button>;
  return (
    <form onSubmit={save} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input className="tfh-input" style={{ width: 70 }} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency" />
      <input className="tfh-input" style={{ width: 140 }} type="number" min="0" step="0.01" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Approved contract value" />
      <button className="tfh-btn tfh-btn-accent pmy-btn-sm">Save</button>
      <button type="button" className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setEditing(false)}>Cancel</button>
      {error && <span style={{ fontSize: 12, color: "var(--pri-high)" }}>{error}</span>}
    </form>
  );
};

export const PaymentsView = ({ workspaceId, projects, viewer }) => {
  const role = viewer.role;
  const canEdit = role === "accounts";
  const amounts = seesFinance(role);
  const [data, setData] = useState(null);
  const [contracts, setContracts] = useState([]);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState(null); // { id, kind: "edit" | "receipts" } or { projectId, kind: "new" }

  const load = useCallback(async () => {
    try {
      const res = await api.getPayments(workspaceId);
      if (seesFinance(role)) setContracts((await api.getContracts(workspaceId)).contracts);
      setData(res); setError("");
    } catch (err) { setError(err.message); }
  }, [workspaceId, role]);
  useEffect(() => {
    load();
    const socket = getSocket();
    socket?.on("payments:changed", load);
    return () => socket?.off("payments:changed", load);
  }, [load]);

  if (error) return <div className="tfh-card" style={{ padding: 20, color: "var(--pri-high)", fontSize: 13 }}>{error}</div>;
  if (!data) return <div style={{ padding: 30, display: "flex", justifyContent: "center" }}><Spinner /></div>;

  // Finance roles see every project with a contract or a schedule; PM/BA
  // only the projects the server sent them.
  const projectIds = amounts
    ? [...new Set([...contracts.filter((c) => c.contractValue != null).map((c) => c.id), ...data.milestones.map((m) => m.projectId)])]
    : [...new Set(data.milestones.map((m) => m.projectId))];
  const groups = projectIds
    .map((id) => {
      const contract = contracts.find((c) => c.id === id);
      const project = projects.find((p) => p.id === id);
      return { id, name: contract?.name || project?.name || "Project", identifier: contract?.identifier || project?.identifier, contract, rows: data.milestones.filter((m) => m.projectId === id) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const unscheduled = canEdit ? contracts.filter((c) => !projectIds.includes(c.id)) : [];

  const create = async (projectId, form) => { await api.createPaymentMilestone(workspaceId, { ...form, projectId }); setPanel(null); load(); };
  const update = async (id, form) => { await api.updatePaymentMilestone(workspaceId, id, form); setPanel(null); load(); };
  const chooseStatus = async (m, status) => {
    if (status === m.status) return;
    const outstanding = Math.max(m.amount - m.received, 0);
    if (status === "paid" || status === "partially_paid") {
      // Money moves the status: open the receipt form, the full balance filled in for "Paid".
      setPanel({ id: m.id, kind: "receipts", prefill: status === "paid" ? Math.round(outstanding * 100) / 100 : "" });
      return;
    }
    if (m.received > 0) {
      window.alert(`${m.title} has receipts recorded. Delete them under Receipts first to set it back to ${PAYMENT_STATUS[status].label}.`);
      return;
    }
    try {
      await api.updatePaymentMilestone(workspaceId, m.id, status === "invoiced"
        ? { invoicedOn: m.invoicedOn || localDateStr() }
        : { invoicedOn: null, invoiceNo: "" });
      if (status === "invoiced") setPanel({ id: m.id, kind: "edit" }); // add the invoice number
      load();
    } catch (err) { window.alert(err.message); }
  };
  const remove = async (id) => {
    if (!window.confirm("Delete this payment milestone and its receipts?")) return;
    try { await api.deletePaymentMilestone(workspaceId, id); load(); } catch (err) { window.alert(err.message); }
  };

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <div className="tfh-display" style={{ fontSize: 24, fontWeight: 600, marginBottom: 4, display: "flex", alignItems: "center", gap: 10 }}>
          <Wallet size={20} color="var(--accent)" /> Payments
        </div>
        <div style={{ fontSize: 13, color: "var(--text-dim)", lineHeight: 1.5 }}>
          {canEdit && "Payment milestones, invoices and verified receipts. Change a status from its menu: Invoiced records the invoice; Partially Paid and Paid open the receipt form, because a milestone is Paid only when receipts cover its amount."}
          {role === "executive" && "Payment milestones and collections across the portfolio. Read-only."}
          {!amounts && "Payment status for your projects. Amounts and invoices stay with Accounts and management. Completing delivery work doesn't mean a milestone has been paid."}
        </div>
      </div>

      {groups.length === 0 && <div className="tfh-card" style={{ padding: 20, fontSize: 13, color: "var(--text-faint)" }}>No payment milestones yet.</div>}

      {groups.map((g) => {
        const scheduled = sum(g.rows.map((m) => m.amount));
        const received = sum(g.rows.map((m) => m.received));
        const contractValue = g.contract?.contractValue;
        return (
          <div key={g.id} className="tfh-card" style={{ padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
              {g.identifier && <span className="pmy-project-badge">{g.identifier}</span>}
              <span style={{ fontSize: 14, fontWeight: 700 }}>{g.name}</span>
              {amounts && (
                <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
                  {contractValue != null ? <>Contract {fmtMoney(contractValue, g.contract.currency)} · </> : <>No contract value · </>}
                  received {fmtMoney(received, g.contract?.currency)}{contractValue ? ` (${Math.round((received / contractValue) * 100)}%)` : ""}
                  {contractValue != null && scheduled !== contractValue && <span style={{ color: "var(--pri-medium)" }}> · schedule totals {fmtMoney(scheduled, g.contract?.currency)}</span>}
                </span>
              )}
              <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                {canEdit && g.contract && <ContractEditor workspaceId={workspaceId} contract={g.contract} onSaved={load} />}
                {canEdit && <button className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setPanel({ projectId: g.id, kind: "new" })}><Plus size={12} /> Payment milestone</button>}
              </span>
            </div>
            {panel?.kind === "new" && panel.projectId === g.id && (
              <PaymentForm submitLabel="Add" onSubmit={(form) => create(g.id, form)} onCancel={() => setPanel(null)} />
            )}
            {g.rows.length > 0 && (
              <table className="pmy-pay-table">
                <thead>
                  <tr>
                    <th>Milestone</th><th>Deliverable</th><th>Due</th>
                    {amounts && <><th className="num">Amount</th><th className="num">Received</th><th>Invoice</th></>}
                    <th>Status</th>{amounts && <th />}
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((m) => (
                    <React.Fragment key={m.id}>
                      <tr>
                        <td style={{ fontWeight: 600 }}>{m.title}</td>
                        <td style={{ color: "var(--text-dim)" }}>{m.deliverable || "—"}</td>
                        <td style={{ whiteSpace: "nowrap", color: m.overdue ? "var(--pri-high)" : undefined }}>{m.dueDate ? isoToDisplay(m.dueDate) : "—"}</td>
                        {amounts && (
                          <>
                            <td className="num">{fmtMoney(m.amount, m.currency)}</td>
                            <td className="num">{fmtMoney(m.received, m.currency)}</td>
                            <td style={{ whiteSpace: "nowrap", color: "var(--text-dim)" }}>{m.invoiceNo ? `${m.invoiceNo} · ${isoToDisplay(m.invoicedOn)}` : m.invoicedOn ? isoToDisplay(m.invoicedOn) : "—"}</td>
                          </>
                        )}
                        <td>{canEdit ? <PaymentStatusMenu m={m} onChoose={chooseStatus} /> : <PaymentStatus m={m} />}</td>
                        {amounts && (
                          <td>
                            <div className="pmy-pay-actions">
                              <button className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setPanel(panel?.id === m.id && panel.kind === "receipts" ? null : { id: m.id, kind: "receipts" })}>Receipts</button>
                              {canEdit && <button className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setPanel(panel?.id === m.id && panel.kind === "edit" ? null : { id: m.id, kind: "edit" })} aria-label="Edit"><Pencil size={12} /></button>}
                              {canEdit && <button className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => remove(m.id)} aria-label="Delete"><Trash2 size={12} /></button>}
                            </div>
                          </td>
                        )}
                      </tr>
                      {panel?.id === m.id && (
                        <tr>
                          <td colSpan={amounts ? 8 : 4} style={{ paddingTop: 0 }}>
                            {panel.kind === "edit"
                              ? <PaymentForm initial={m} submitLabel="Save" onSubmit={(form) => update(m.id, form)} onCancel={() => setPanel(null)} />
                              : <ReceiptsPanel key={`${m.id}-${panel.prefill ?? ""}`} workspaceId={workspaceId} milestone={m} canEdit={canEdit} onChanged={load} prefill={panel.prefill} />}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}

      {unscheduled.length > 0 && (
        <div className="tfh-card" style={{ padding: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Projects without a payment schedule</div>
          {unscheduled.map((c) => (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0", borderTop: "1px solid var(--line)", flexWrap: "wrap" }}>
              <span style={{ fontSize: 13, flex: 1 }}>{c.name}</span>
              <ContractEditor workspaceId={workspaceId} contract={c} onSaved={load} />
              <button className="tfh-btn tfh-btn-ghost pmy-btn-sm" onClick={() => setPanel({ projectId: c.id, kind: "new" })}><Plus size={12} /> Payment milestone</button>
              {panel?.kind === "new" && panel.projectId === c.id && (
                <div style={{ width: "100%" }}><PaymentForm submitLabel="Add" onSubmit={(form) => create(c.id, form)} onCancel={() => setPanel(null)} /></div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
