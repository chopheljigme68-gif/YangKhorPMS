// Your profile: name, post, photo, password, sessions.
import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, KeyRound, Loader2, Pencil, X } from "lucide-react";
import { api } from "../api.js";
import SessionsSection from "../auth/SessionsSection.jsx";
import { POST_SUGGESTIONS } from "../lib/constants.js";
import { Avatar, invalidateAvatarCache } from "./common.jsx";

// Change your own password — inside Edit profile. Needs the current one; the
// server signs out every other session and hands this one a fresh token.
const ChangePasswordSection = () => {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }

  const submit = async () => {
    if (next.length < 8) { setMsg({ ok: false, text: "The new password must be at least 8 characters." }); return; }
    if (next !== confirm) { setMsg({ ok: false, text: "The two new passwords don't match." }); return; }
    setBusy(true); setMsg(null);
    try {
      await api.changePassword(current, next);
      setCurrent(""); setNext(""); setConfirm("");
      setMsg({ ok: true, text: "Password changed. You've been signed out everywhere else." });
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, marginBottom: 14 }}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="tfh-btn tfh-btn-ghost" style={{ fontSize: 12.5, padding: "4px 6px" }} aria-expanded={open}>
        <KeyRound size={13} /> Change password {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>
      {open && (
        <div className="tfh-expand-in" style={{ display: "grid", gap: 10, marginTop: 10 }}>
          <div><label className="tfh-label" htmlFor="pw-current">Current password</label><input id="pw-current" type="password" autoComplete="current-password" className="tfh-input" value={current} onChange={(e) => setCurrent(e.target.value)} /></div>
          <div><label className="tfh-label" htmlFor="pw-new">New password <span style={{ textTransform: "none", fontWeight: 400, color: "var(--text-faint)" }}>(8+ characters)</span></label><input id="pw-new" type="password" autoComplete="new-password" className="tfh-input" value={next} onChange={(e) => setNext(e.target.value)} /></div>
          <div><label className="tfh-label" htmlFor="pw-confirm">New password again</label><input id="pw-confirm" type="password" autoComplete="new-password" className="tfh-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} /></div>
          {msg && <div role="status" style={{ fontSize: 12, color: msg.ok ? "var(--success)" : "var(--pri-high)" }}>{msg.text}</div>}
          <div><button type="button" className="tfh-btn" onClick={submit} disabled={busy || !current || !next || !confirm}>{busy ? "Changing…" : "Change password"}</button></div>
        </div>
      )}
    </div>
  );
};

export const EditProfileModal = ({ member, currentUser, workspaceId, onClose, onProfileUpdated, onMembersUpdated }) => {
  const [name, setName] = useState(currentUser.name);
  const [title, setTitle] = useState(member?.title || "");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const handleAvatarFile = async (files) => {
    const file = files?.[0];
    if (!file) return;
    setAvatarBusy(true);
    setError("");
    try {
      const { user } = await api.uploadAvatar(file);
      invalidateAvatarCache(user.id);
      onProfileUpdated(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setAvatarBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const save = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError("");
    try {
      if (name.trim() !== currentUser.name) {
        const { user } = await api.updateProfile(name.trim());
        onProfileUpdated(user);
      }
      if (workspaceId && title.trim() && title.trim() !== member?.title) {
        const { members } = await api.setMemberTitle(workspaceId, currentUser.id, title.trim());
        onMembersUpdated(members);
      }
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="tfh-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="tfh-card tfh-modal-card" style={{ width: "100%", maxWidth: 420, padding: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
          <span className="tfh-display" style={{ fontSize: 19, fontWeight: 600 }}>Edit profile</span>
          <button className="tfh-btn tfh-btn-ghost" style={{ padding: 6 }} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        <div style={{ display: "flex", justifyContent: "center", marginBottom: 22 }}>
          <button
            type="button" onClick={() => inputRef.current?.click()} disabled={avatarBusy}
            style={{ position: "relative", border: "none", background: "none", padding: 0, cursor: "pointer" }}
            title="Change photo"
          >
            <Avatar member={member || currentUser} size={76} />
            <div style={{ position: "absolute", bottom: 0, right: 0, width: 26, height: 26, borderRadius: 999, background: "var(--accent)", border: "3px solid var(--panel)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              {avatarBusy ? <Loader2 size={13} color="var(--accent-ink)" className="tfh-pulse" /> : <Pencil size={13} color="var(--accent-ink)" />}
            </div>
            <input ref={inputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => handleAvatarFile(e.target.files)} />
          </button>
        </div>

        <form onSubmit={save}>
          <label className="tfh-label" htmlFor="profile-name">Name</label>
          <input id="profile-name" className="tfh-input" value={name} onChange={(e) => setName(e.target.value)} style={{ marginBottom: 14 }} />

          {workspaceId && (
            <>
              <label className="tfh-label" htmlFor="profile-title">Post / designation</label>
              <input id="profile-title" list="profile-post-suggestions" className="tfh-input" placeholder="e.g. Product Designer" value={title} onChange={(e) => setTitle(e.target.value)} style={{ marginBottom: 16 }} />
              <datalist id="profile-post-suggestions">
                {POST_SUGGESTIONS.map((p) => <option key={p} value={p} />)}
              </datalist>
            </>
          )}

          <ChangePasswordSection />
          <SessionsSection />

          {error && <div style={{ fontSize: 12.5, color: "var(--pri-high)", marginBottom: 14 }}>{error}</div>}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, borderTop: "1px solid var(--line)", paddingTop: 16 }}>
            <button type="button" className="tfh-btn" onClick={onClose}>Cancel</button>
            <button className="tfh-btn tfh-btn-accent" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save changes"}</button>
          </div>
        </form>
      </div>
    </div>
  );
};
