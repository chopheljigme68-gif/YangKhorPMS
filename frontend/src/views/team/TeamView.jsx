// Team view.
import { useEffect, useState } from "react";
import { CheckCircle2, Lock, UserPlus, X } from "lucide-react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../../api.js";
import { ROLE_META, roleLabel } from "../../roles.js";
import { POST_SUGGESTIONS } from "../../lib/constants.js";
import { shortDate } from "../../lib/dates.js";
import { isAssignedTo } from "../../lib/tasks.js";
import { ReminderTag } from "../../components/DateField.jsx";
import { Avatar, Spinner } from "../../components/common.jsx";
import { RoleBadge } from "../../components/RoleBadge.jsx";
import { PostEditor, RemoveMemberButton, RoleSelect } from "./members.jsx";
import { ProjectReportPanel, ReportPanel } from "./reports.jsx";

export const TeamView = ({ tasks, users, currentUser, onOpen, onSetRole, onSetTitle, onInvite, onRemoveMember, canManage, workspaceId, projects, onSetProjectLead }) => {
  const isAdmin = currentUser.role === "admin";
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteStatus, setInviteStatus] = useState(null);
  const [inviting, setInviting] = useState(false);
  const [roleBusy, setRoleBusy] = useState(null);
  const [removeBusy, setRemoveBusy] = useState(null);
  const [workload, setWorkload] = useState(null);
  const [workloadLoading, setWorkloadLoading] = useState(true);

  useEffect(() => {
    if (!canManage || !workspaceId) { setWorkloadLoading(false); return; }
    let cancelled = false;
    setWorkloadLoading(true);
    api.getWorkload(workspaceId)
      .then((res) => { if (!cancelled) setWorkload(res.workload); })
      .catch(() => { if (!cancelled) setWorkload(null); })
      .finally(() => { if (!cancelled) setWorkloadLoading(false); });
    return () => { cancelled = true; };
  }, [canManage, workspaceId]);

  const chartData = (workload || []).map((w) => ({
    id: w.id,
    name: w.name.split(" ")[0],
    fullName: w.name,
    active: w.active,
    shipped: w.shipped ?? 0,
    color: users.find((u) => u.id === w.id)?.color || "var(--accent)",
  }));

  // Which bar is selected. Clicking the same one again clears it, so the
  // panel isn't a thing you can open but never close.
  const [selectedBar, setSelectedBar] = useState(null);
  const selected = chartData.find((d) => d.id === selectedBar) || null;
  const selectedTasks = selected
    ? tasks.filter((t) => isAssignedTo(t, selected.id) && t.status === "done")
    : [];

  const submitInvite = async (e) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setInviteStatus(null);
    try {
      const result = await onInvite(inviteEmail.trim());
      setInviteStatus({ ok: true, text: result.status === "added" ? `${inviteEmail} is on the team now.` : `Invite sent — they'll join automatically when they sign up.` });
      setInviteEmail("");
    } catch (err) {
      setInviteStatus({ ok: false, text: err.message });
    } finally {
      setInviting(false);
    }
  };

  const changeRole = async (userId, role) => {
    setRoleBusy(userId);
    try {
      await onSetRole(userId, role);
    } catch (err) {
      alert(err.message);
    } finally {
      setRoleBusy(null);
    }
  };

  const removeMember = async (userId) => {
    setRemoveBusy(userId);
    try {
      await onRemoveMember(userId);
    } catch (err) {
      alert(err.message);
    } finally {
      setRemoveBusy(null);
    }
  };

  return (
    <div className="tfh-fade-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <datalist id="post-suggestions">
        {POST_SUGGESTIONS.map((p) => <option key={p} value={p} />)}
      </datalist>
      <div>
        <div className="tfh-display" style={{ fontSize: 26, fontWeight: 600, marginBottom: 4 }}>The team</div>
        <div style={{ fontSize: 13.5, color: "var(--text-dim)" }}>
          Signed in as <strong>{currentUser.name}</strong> · <RoleBadge role={currentUser.role} />
          {isAdmin ? " — you can set roles, choose each project's PM, and remove members." : " — only the admin can change roles."}
        </div>
      </div>

      <ReportPanel
        workspaceId={workspaceId} users={users} projects={projects}
        currentUser={currentUser} canManage={canManage}
      />

      <ProjectReportPanel
        workspaceId={workspaceId} projects={projects}
        currentUser={currentUser} canManage={canManage}
      />

      {/* Who holds which role, at a glance. */}
      <div className="tfh-card" style={{ padding: "14px 18px", display: "flex", gap: 22, flexWrap: "wrap" }}>
        {["executive", "admin", "pm", "ba", "accounts"].map((role) => {
          const holders = users.filter((m) => m.role === role);
          if (!holders.length) return null;
          const Icon = ROLE_META[role].icon;
          return (
            <div key={role} style={{ display: "flex", alignItems: "flex-start", gap: 9 }}>
              <Icon size={15} color="var(--accent)" style={{ marginTop: 2 }} />
              <div>
                <div className="tfh-label" style={{ marginBottom: 4 }}>{roleLabel(role)}{holders.length > 1 ? "s" : ""}</div>
                {holders.map((m) => (
                  <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <Avatar member={m} size={18} />
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{m.name}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {isAdmin && (
        <div className="tfh-card" style={{ padding: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>Invite a teammate</div>
          <form onSubmit={submitInvite} style={{ display: "flex", gap: 8 }}>
            <input type="email" className="tfh-input" placeholder="teammate@company.com" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
            <button className="tfh-btn tfh-btn-accent" disabled={inviting} style={{ flexShrink: 0 }}>
              <UserPlus size={14} /> {inviting ? "Sending…" : "Invite"}
            </button>
          </form>
          {inviteStatus && (
            <div style={{ fontSize: 12, marginTop: 10, color: inviteStatus.ok ? "var(--stage-done)" : "var(--pri-high)" }}>{inviteStatus.text}</div>
          )}
          <div style={{ fontSize: 11.5, color: "var(--text-faint)", marginTop: 8 }}>
            New teammates join as <strong>Delivery</strong> staff. Set their role and designation below once they're in.
          </div>
        </div>
      )}

      {canManage && (
        <div className="tfh-card" style={{ padding: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 16 }}>Active workload <span style={{ fontWeight: 400, color: "var(--text-faint)" }}>— across every project</span></div>
          {workloadLoading ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "20px 0", justifyContent: "center" }}><Spinner size={16} /> <span style={{ fontSize: 12, color: "var(--text-dim)" }}>Loading…</span></div>
          ) : chartData.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "var(--text-faint)", textAlign: "center", padding: "20px 0" }}>No workload data yet.</div>
          ) : (
            <div style={{ width: "100%", height: 180 }}>
              <ResponsiveContainer>
                <BarChart data={chartData} margin={{ top: 0, right: 8, left: -20, bottom: 0 }}>
                  <XAxis dataKey="name" tick={{ fill: "var(--chart-tick)", fontSize: 11 }} axisLine={{ stroke: "var(--chart-grid)" }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: "var(--chart-tick)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: "var(--chart-tooltip-bg)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} cursor={{ fill: "var(--raised)" }} />
                  <Bar
                    dataKey="active" radius={[6, 6, 0, 0]}
                    cursor="pointer"
                    onClick={(bar) => setSelectedBar((prev) => (prev === bar?.id ? null : bar?.id))}
                  >
                    {chartData.map((d, i) => (
                      <Cell
                        key={i} fill={d.color}
                        // Dim the others once something is selected, so the
                        // chart itself shows what the panel below is about.
                        fillOpacity={selectedBar && selectedBar !== d.id ? 0.35 : 1}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          {!workloadLoading && chartData.length > 0 && !selected && (
            <div style={{ fontSize: 11.5, color: "var(--text-faint)", marginTop: 8 }}>
              Click a bar to see what that person has completed.
            </div>
          )}
          {selected && (
            <div className="tfh-fade-in" style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                <Avatar member={users.find((u) => u.id === selected.id)} size={22} />
                <span style={{ fontSize: 13, fontWeight: 700 }}>{selected.fullName}</span>
                <span className="tfh-chip" style={{ background: "var(--raised)", color: "var(--stage-done)", fontSize: 11 }}>
                  <CheckCircle2 size={11} /> {selectedTasks.length} completed
                </span>
                <span className="tfh-chip" style={{ background: "var(--raised)", color: "var(--text-dim)", fontSize: 11 }}>
                  {selected.active} active
                </span>
                <button className="tfh-btn tfh-btn-ghost" style={{ marginLeft: "auto", fontSize: 11, padding: "3px 8px" }} onClick={() => setSelectedBar(null)}>
                  <X size={11} /> Clear
                </button>
              </div>
              {selectedTasks.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-faint)" }}>Nothing completed yet.</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 220, overflowY: "auto" }}>
                  {[...selectedTasks]
                    .sort((a, b) => (b.due || "").localeCompare(a.due || ""))
                    .map((t) => (
                      <button
                        key={t.id} onClick={() => onOpen(t)} className="tfh-search-result"
                        style={{ padding: "6px 8px", gap: 8 }} title={t.title}
                      >
                        <CheckCircle2 size={12} color="var(--stage-done)" style={{ flexShrink: 0 }} />
                        <span style={{ fontSize: 12.5, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}<ReminderTag from={t.reminderFrom} style={{ marginLeft: 6 }} /></span>
                        {t.due && <span className="tfh-mono" style={{ fontSize: 10.5, color: "var(--date-scheduled)", flexShrink: 0 }}>{shortDate(t.due)}</span>}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 14 }}>
        {users.map((m) => {
          const isMe = currentUser.id === m.id;
          const showTaskInfo = (canManage || isMe) && m.role !== "executive";
          const mine = tasks.filter((t) => isAssignedTo(t, m.id));
          const active = mine.filter((t) => t.status !== "done");
          return (
            <div key={m.id} className="tfh-card" style={{ padding: 16, borderColor: isMe ? "var(--accent)" : "var(--line)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                <Avatar member={m} size={36} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {m.name}{isMe && <span style={{ color: "var(--text-faint)", fontWeight: 500 }}> · you</span>}
                  </div>
                  <PostEditor member={m} canEdit={isMe || isAdmin} onSave={(title) => onSetTitle(m.id, title)} />
                </div>
              </div>

              <div style={{ marginBottom: 10 }}><RoleBadge role={m.role} /></div>

              {showTaskInfo ? (
                <>
                  <div style={{ display: "flex", gap: 14, fontSize: 12, color: "var(--text-dim)", marginBottom: 10 }}>
                    <span><strong className="tfh-mono" style={{ color: "var(--text)" }}>{active.length}</strong> active</span>
                    <span><strong className="tfh-mono" style={{ color: "var(--text)" }}>{mine.length - active.length}</strong> shipped</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 12 }}>
                    {active.slice(0, 3).map((t) => (
                      <button key={t.id} onClick={() => onOpen(t)} style={{ textAlign: "left", background: "var(--raised)", border: "none", color: "var(--text-dim)", fontSize: 12, padding: "6px 8px", borderRadius: 7 }}>{t.title}<ReminderTag from={t.reminderFrom} style={{ marginLeft: 6 }} /></button>
                    ))}
                    {active.length === 0 && <div style={{ fontSize: 12, color: "var(--text-faint)" }}>Nothing active — fully clear.</div>}
                  </div>
                </>
              ) : m.role === "executive" ? null : (
                <div style={{ fontSize: 11.5, color: "var(--text-faint)", marginBottom: 12, display: "flex", alignItems: "center", gap: 6 }}>
                  <Lock size={11} /> Only visible to {m.name.split(" ")[0]} and the project managers
                </div>
              )}

              {isAdmin && (
                <RoleSelect
                  style={{ fontSize: 12 }} value={m.role} disabled={roleBusy === m.id || removeBusy === m.id}
                  onChange={(e) => changeRole(m.id, e.target.value)} ariaLabel={`${m.name}'s role`}
                />
              )}

              {isAdmin && m.role !== "executive" && projects.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontSize: 10.5, color: "var(--text-faint)", textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 5 }}>Project manager of</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {projects.map((p) => {
                      const isLeadHere = p.leadId === m.id;
                      return (
                        <button
                          key={p.id}
                          onClick={() => onSetProjectLead(p.id, isLeadHere ? null : m.id)}
                          className="tfh-chip"
                          style={{
                            background: isLeadHere ? "var(--accent-soft)" : "var(--raised)",
                            color: isLeadHere ? "var(--accent)" : "var(--text-faint)",
                            border: isLeadHere ? "1px solid var(--accent)" : "1px solid transparent",
                            cursor: "pointer", fontSize: 10.5, maxWidth: 130,
                          }}
                          title={isLeadHere ? `Remove as PM of ${p.name}` : `Make PM of ${p.name}`}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                          {isLeadHere && <X size={10} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {isAdmin && !isMe && (
                removeBusy === m.id ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontSize: 12, color: "var(--text-dim)" }}><Spinner size={13} /> Removing…</div>
                ) : (
                  <RemoveMemberButton onConfirm={() => removeMember(m.id)} />
                )
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
