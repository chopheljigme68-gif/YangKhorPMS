// Super Admin: every workspace and account.
import { useCallback, useEffect, useState } from "react";
import { Building2, Check, Crown, Lock, Plus, Search, UserPlus, Users } from "lucide-react";
import { api } from "../api.js";
import { useWorkspace } from "../context/WorkspaceContext.jsx";
import { MULTI_WORKSPACE } from "../features.js";
import { roleLabel } from "../roles.js";
import { Avatar, Spinner } from "../components/common.jsx";
import { RoleSelect } from "./team/members.jsx";

/* ------------------------------------------------------------------ */
/* Super Admin — the whole system: every workspace, every account        */
/* ------------------------------------------------------------------ */

// A password the server made up, shown exactly once with a copy button.
const OneTimePassword = ({ email, password, onDone }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(`Email: ${email}\nPassword: ${password}`); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <div className="tfh-onetime" role="status">
      <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Give these sign-in details to the person — the password is shown only now</div>
      <div className="tfh-mono" style={{ fontSize: 13, lineHeight: 1.7 }}>
        <div>Email: <strong>{email}</strong></div>
        <div>Password: <strong style={{ letterSpacing: 0.5 }}>{password}</strong></div>
      </div>
      <div style={{ fontSize: 11.5, color: "var(--text-dim)", margin: "6px 0 10px" }}>
        They should change it after signing in (their name, top right → Edit profile → Change password).
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="tfh-btn" onClick={copy}>{copied ? <><Check size={13} /> Copied</> : "Copy details"}</button>
        <button type="button" className="tfh-btn tfh-btn-ghost" onClick={onDone}>Done</button>
      </div>
    </div>
  );
};

export const SuperAdminView = ({ currentUserId, onOpenWorkspace }) => {
  const { refresh: refreshWorkspaces, create: createWorkspace } = useWorkspace();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(null); // id of the row an action is running on
  const [notice, setNotice] = useState(null); // { email, password } or { text }
  const [rowError, setRowError] = useState({});

  const load = useCallback(async () => {
    try { setData(await api.superAdminOverview()); setError(""); }
    catch (err) { setError(err.message || "Couldn't load the system overview."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // ---- new account form ----
  const [form, setForm] = useState({ name: "", email: "", workspaceId: "", role: "member", password: "", superAdmin: false });
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const createAccount = async (e) => {
    e.preventDefault();
    setFormBusy(true); setFormError("");
    try {
      const res = await api.superAdminCreateUser({
        name: form.name, email: form.email.trim(),
        password: form.password || undefined,
        workspaceId: form.workspaceId || undefined, role: form.workspaceId || !MULTI_WORKSPACE ? form.role : undefined,
        superAdmin: form.superAdmin,
      });
      setNotice(res.temporaryPassword
        ? { email: res.user.email, password: res.temporaryPassword }
        : { text: `Account created for ${res.user.email} with the password you set.` });
      setForm({ name: "", email: "", workspaceId: form.workspaceId, role: "member", password: "", superAdmin: false });
      await load();
    } catch (err) { setFormError(err.message); }
    finally { setFormBusy(false); }
  };

  // ---- new workspace ----
  const [wsName, setWsName] = useState("");
  const [wsBusy, setWsBusy] = useState(false);
  const [wsError, setWsError] = useState("");
  const addWorkspace = async (e) => {
    e.preventDefault();
    if (!wsName.trim()) return;
    setWsBusy(true); setWsError("");
    try { await createWorkspace(wsName.trim()); setWsName(""); await load(); }
    catch (err) { setWsError(err.message); }
    finally { setWsBusy(false); }
  };

  const act = async (rowId, fn) => {
    setBusy(rowId); setRowError((m) => ({ ...m, [rowId]: "" }));
    try { await fn(); await load(); }
    catch (err) { setRowError((m) => ({ ...m, [rowId]: err.message })); }
    finally { setBusy(null); }
  };

  if (error) return <div className="tfh-card" style={{ padding: 20, color: "var(--pri-high)", fontSize: 13 }}>{error}</div>;
  if (!data) return <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 30, justifyContent: "center" }}><Spinner /> <span style={{ fontSize: 13, color: "var(--text-dim)" }}>Loading…</span></div>;

  const needle = query.trim().toLowerCase();
  const users = data.users.filter((u) => !needle || `${u.name} ${u.email}`.toLowerCase().includes(needle));
  const superAdmins = data.users.filter((u) => u.isSuperAdmin).length;

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <div className="tfh-display" style={{ fontSize: 26, fontWeight: 600, marginBottom: 4, display: "flex", alignItems: "center", gap: 10 }}>
          <Crown size={22} color="var(--accent)" /> Super Admin
        </div>
        <div style={{ fontSize: 13.5, color: "var(--text-dim)" }}>
          {MULTI_WORKSPACE
            ? "The whole system: every workspace and every account. You can open any workspace as its admin without being added to it."
            : "Every account on the system: create accounts, reset passwords and set roles."}
        </div>
      </div>

      {notice && (notice.password
        ? <OneTimePassword email={notice.email} password={notice.password} onDone={() => setNotice(null)} />
        : <div className="tfh-onetime" role="status" style={{ display: "flex", alignItems: "center", gap: 10 }}><Check size={15} color="var(--success)" /><span style={{ flex: 1, fontSize: 13 }}>{notice.text}</span><button className="tfh-btn tfh-btn-ghost" onClick={() => setNotice(null)}>Done</button></div>)}

      <div className="tfh-sa-stats">
        {[...(MULTI_WORKSPACE ? [["Workspaces", data.workspaces.length]] : []), ["Accounts", data.users.length], ["Super Admins", superAdmins]].map(([label, n]) => (
          <div key={label} className="tfh-card" style={{ padding: "14px 16px" }}>
            <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--text-faint)", fontWeight: 700 }}>{label}</div>
            <div style={{ fontSize: 24, fontWeight: 700, marginTop: 2 }}>{n}</div>
          </div>
        ))}
      </div>

      {/* Workspaces — multi-workspace builds only */}
      {MULTI_WORKSPACE && <div className="tfh-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          <Building2 size={15} color="var(--accent)" />
          <span style={{ fontSize: 14, fontWeight: 700 }}>Workspaces</span>
          <form onSubmit={addWorkspace} style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            <input className="tfh-input" placeholder="New workspace name" value={wsName} onChange={(e) => setWsName(e.target.value)} style={{ fontSize: 12.5, width: 220 }} aria-label="New workspace name" />
            <button className="tfh-btn tfh-btn-accent" disabled={wsBusy || !wsName.trim()}><Plus size={13} /> {wsBusy ? "Creating…" : "Create"}</button>
          </form>
        </div>
        {wsError && <div style={{ fontSize: 12, color: "var(--pri-high)", marginBottom: 8 }}>{wsError}</div>}
        <div className="tfh-sa-table" role="table" aria-label="Workspaces">
          <div className="tfh-sa-row tfh-sa-head" role="row">
            <span>Name</span><span>Members</span><span>Projects</span><span>Activities</span><span>Your access</span><span />
          </div>
          {data.workspaces.map((w) => (
            <div key={w.id} className="tfh-sa-row" role="row">
              <span style={{ fontWeight: 600 }}>{w.name}</span>
              <span>{w.memberCount}</span>
              <span>{w.projectCount}</span>
              <span>{w.taskCount}</span>
              <span>{w.superAdminAccess
                ? <span className="tfh-chip" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}><Crown size={10} /> Super Admin</span>
                : <span className="tfh-chip" style={{ background: "var(--raised)", color: "var(--text-dim)" }}>{roleLabel(w.role)}</span>}</span>
              <span style={{ textAlign: "right" }}>
                <button className="tfh-btn tfh-btn-ghost" style={{ fontSize: 12 }} onClick={() => onOpenWorkspace(w.id)}>Open</button>
              </span>
            </div>
          ))}
        </div>
      </div>}

      {/* New account */}
      <form onSubmit={createAccount} className="tfh-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <UserPlus size={15} color="var(--accent)" />
          <span style={{ fontSize: 14, fontWeight: 700 }}>Create an account</span>
        </div>
        <div style={{ fontSize: 12, color: "var(--text-faint)", marginBottom: 12 }}>
          For staff who can't use an email invite. Leave the password empty and a strong one is made for you and shown once.
        </div>
        <div className="tfh-sa-form">
          <div><label className="tfh-label" htmlFor="sa-name">Full name</label><input id="sa-name" className="tfh-input" value={form.name} onChange={setF("name")} required /></div>
          <div><label className="tfh-label" htmlFor="sa-email">Email</label><input id="sa-email" type="email" className="tfh-input" value={form.email} onChange={setF("email")} required /></div>
          {MULTI_WORKSPACE && (
            <div>
              <label className="tfh-label" htmlFor="sa-ws">Add to workspace</label>
              <select id="sa-ws" className="tfh-input" value={form.workspaceId} onChange={setF("workspaceId")}>
                <option value="">— not yet —</option>
                {data.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="tfh-label" htmlFor="sa-role">Role</label>
            <RoleSelect value={form.role} onChange={setF("role")} disabled={MULTI_WORKSPACE && !form.workspaceId} ariaLabel="Role" />
          </div>
          <div>
            <label className="tfh-label" htmlFor="sa-pw">Password <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(optional, 8+)</span></label>
            <input id="sa-pw" type="text" autoComplete="new-password" className="tfh-input" value={form.password} onChange={setF("password")} placeholder="Generate one for me" />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: "var(--text-dim)", alignSelf: "end", paddingBottom: 9, cursor: "pointer" }}>
            <input type="checkbox" checked={form.superAdmin} onChange={setF("superAdmin")} /> Make Super Admin
          </label>
        </div>
        {formError && <div role="alert" style={{ fontSize: 12, color: "var(--pri-high)", marginTop: 10 }}>{formError}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
          <button className="tfh-btn tfh-btn-accent" disabled={formBusy || !form.name.trim() || !form.email.trim()}><UserPlus size={13} /> {formBusy ? "Creating…" : "Create account"}</button>
        </div>
      </form>

      {/* Accounts */}
      <div className="tfh-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          <Users size={15} color="var(--accent)" />
          <span style={{ fontSize: 14, fontWeight: 700 }}>Accounts</span>
          <div className="tfh-project-search" style={{ marginLeft: "auto", width: 240, margin: "0 0 0 auto" }}>
            <Search size={12} color="var(--text-faint)" />
            <input className="tfh-project-search-input" placeholder="Search name or email…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search accounts" />
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {users.map((u) => {
            const isMe = u.id === currentUserId;
            const notIn = data.workspaces.filter((w) => !u.memberships.some((m) => m.workspaceId === w.id));
            return (
              <div key={u.id} className="tfh-sa-user">
                <Avatar member={u} size={30} />
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600 }}>{u.name}</span>
                    {isMe && <span style={{ fontSize: 11, color: "var(--text-faint)" }}>(you)</span>}
                    {u.isSuperAdmin && <span className="tfh-chip" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}><Crown size={10} /> Super Admin</span>}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-faint)" }}>{u.email}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                    {u.memberships.map((m) => (
                      <span key={m.workspaceId} className="tfh-sa-membership">
                        <Building2 size={10} /> {m.workspaceName}
                        <RoleSelect
                          className="" value={m.role} disabled={busy === u.id}
                          onChange={(e) => act(u.id, () => api.superAdminSetMembership(m.workspaceId, u.id, e.target.value))}
                          ariaLabel={`${u.name}'s role in ${m.workspaceName}`}
                        />
                      </span>
                    ))}
                    {u.memberships.length === 0 && <span style={{ fontSize: 11.5, color: "var(--text-faint)" }}>Not in any workspace</span>}
                    {notIn.length > 0 && (
                      <select
                        className="tfh-sa-add" value="" disabled={busy === u.id}
                        onChange={(e) => e.target.value && act(u.id, () => api.superAdminSetMembership(e.target.value, u.id, "member"))}
                        aria-label={`Add ${u.name} to a workspace`}
                      >
                        <option value="">+ Add to workspace…</option>
                        {notIn.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    )}
                  </div>
                  {rowError[u.id] && <div style={{ fontSize: 11.5, color: "var(--pri-high)", marginTop: 6 }}>{rowError[u.id]}</div>}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {!isMe && (
                    <button
                      className="tfh-btn" style={{ fontSize: 12 }} disabled={busy === u.id}
                      onClick={() => act(u.id, async () => { const r = await api.superAdminResetPassword(u.id); setNotice({ email: r.email, password: r.temporaryPassword }); })}
                      title="Make a new password for this person and sign out their sessions"
                    >
                      <Lock size={12} /> Reset password
                    </button>
                  )}
                  <button
                    className="tfh-btn tfh-btn-ghost" style={{ fontSize: 12 }} disabled={busy === u.id || (u.isSuperAdmin && superAdmins <= 1)}
                    onClick={() => act(u.id, async () => { await api.superAdminSetSuperAdmin(u.id, !u.isSuperAdmin); if (isMe) await refreshWorkspaces(); })}
                    title={u.isSuperAdmin && superAdmins <= 1 ? "The system needs at least one Super Admin" : u.superAdminFromEnv ? "Set by PLATFORM_ADMIN_EMAILS on the server" : ""}
                  >
                    <Crown size={12} /> {u.isSuperAdmin ? "Remove Super Admin" : "Make Super Admin"}
                  </button>
                </div>
              </div>
            );
          })}
          {users.length === 0 && <div style={{ fontSize: 12.5, color: "var(--text-faint)", padding: 10 }}>No account matches “{query}”.</div>}
        </div>
      </div>
    </div>
  );
};
