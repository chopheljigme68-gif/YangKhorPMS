import React, { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Monitor, LogOut } from "lucide-react";
import { api } from "../api.js";

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "Active now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

// Every browser you're signed in on, with a way to sign any of them out.
export default function SessionsSection() {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState(null);
  const [idleMinutes, setIdleMinutes] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api.listSessions();
      setSessions(data.sessions);
      setIdleMinutes(Math.round(data.idleTimeoutMs / 60000));
      setError("");
    } catch (err) { setError(err.message); }
  }, []);
  useEffect(() => { if (open) load(); }, [open, load]);

  const revoke = async (id) => {
    setBusy(id);
    try { await api.revokeSession(id); await load(); } catch (err) { setError(err.message); } finally { setBusy(null); }
  };
  const revokeOthers = async () => {
    setBusy("others");
    try { await api.revokeOtherSessions(); await load(); } catch (err) { setError(err.message); } finally { setBusy(null); }
  };
  const others = (sessions || []).filter((s) => !s.current);

  return (
    <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, marginBottom: 14 }}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="tfh-btn tfh-btn-ghost" style={{ fontSize: 12.5, padding: "4px 6px" }} aria-expanded={open}>
        <Monitor size={13} /> Where you're signed in {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>
      {open && (
        <div className="tfh-expand-in pmy-sessions">
          {idleMinutes ? <div className="pmy-sessions-note">You're signed out automatically after {idleMinutes} minutes without activity.</div> : null}
          {sessions === null && !error && <div className="pmy-sessions-note">Loading…</div>}
          {(sessions || []).map((s) => (
            <div key={s.id} className="pmy-session-row">
              <div>
                <div className="pmy-session-device">{s.device}{s.current && <span className="pmy-session-current">This browser</span>}</div>
                <div className="pmy-session-meta">{s.ip || "Unknown address"} · {s.current ? "Active now" : ago(s.lastActiveAt)} · signed in {new Date(s.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</div>
              </div>
              {!s.current && (
                <button type="button" className="tfh-btn tfh-btn-ghost" onClick={() => revoke(s.id)} disabled={busy === s.id} aria-label={`Sign out ${s.device}`}>
                  {busy === s.id ? "…" : <><LogOut size={12} /> Sign out</>}
                </button>
              )}
            </div>
          ))}
          {others.length > 0 && (
            <div><button type="button" className="tfh-btn" onClick={revokeOthers} disabled={busy === "others"}>{busy === "others" ? "Signing out…" : "Sign out everywhere else"}</button></div>
          )}
          {error && <div role="alert" style={{ fontSize: 12, color: "var(--pri-high)" }}>{error}</div>}
        </div>
      )}
    </div>
  );
}
