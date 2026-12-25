// Account menu.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Crown, LogOut, Pencil } from "lucide-react";
import { Avatar } from "../common.jsx";
import { RoleBadge } from "../RoleBadge.jsx";

export const AccountMenu = ({ member, authUser, onEditProfile, onSignOut }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onClick); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const act = (fn) => { setOpen(false); fn(); };

  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className={`tfh-account-trigger ${open ? "open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={member?.name}
      >
        <Avatar member={member} size={26} />
        {/* Name hides on narrow screens — the avatar alone is the control
            there, rather than an ellipsised name taking the whole bar. */}
        <span className="tfh-hide-mobile tfh-account-name">{member?.name}</span>
        <ChevronDown size={13} color="var(--text-faint)" style={{ flexShrink: 0, transition: "transform 0.15s ease", transform: open ? "rotate(180deg)" : "none" }} />
      </button>

      {open && (
        <div className="tfh-card tfh-fade-in" role="menu" style={{ position: "absolute", right: 0, top: 44, width: 268, zIndex: 30, padding: 0, overflow: "hidden" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "14px 14px 13px", borderBottom: "1px solid var(--line)" }}>
            <Avatar member={member} size={38} />
            <div style={{ minWidth: 0, flex: 1 }}>
              {/* Full name, wrapping rather than truncating — the reason
                  this moved out of the sidebar in the first place. */}
              <div style={{ fontSize: 13.5, fontWeight: 700, lineHeight: 1.3 }}>{member?.name}</div>
              {member?.title && <div style={{ fontSize: 11.5, color: "var(--text-dim)", marginTop: 1 }}>{member.title}</div>}
              {authUser?.email && (
                <div className="tfh-mono" style={{ fontSize: 10.5, color: "var(--text-faint)", marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {authUser.email}
                </div>
              )}
            </div>
          </div>

          {(member?.role || authUser?.isPlatformAdmin) && (
            <div style={{ padding: "10px 14px 0", display: "flex", gap: 6, flexWrap: "wrap" }}>
              {authUser?.isPlatformAdmin && <span className="tfh-chip" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}><Crown size={10} /> Super Admin</span>}
              {member?.role && !member.superAdminAccess && <RoleBadge role={member.role} />}
            </div>
          )}

          <div style={{ padding: 8, display: "flex", flexDirection: "column", gap: 2 }}>
            <button role="menuitem" className="tfh-account-item" onClick={() => act(onEditProfile)}>
              <Pencil size={14} /> Edit profile
            </button>
            <button role="menuitem" className="tfh-account-item danger" onClick={() => act(onSignOut)}>
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
