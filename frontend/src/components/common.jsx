// Logo, avatars, chips and loaders used everywhere.
import React, { useEffect, useState } from "react";
import { BadgeCheck, Flag, Loader2, Shield, UserX } from "lucide-react";
import { api } from "../api.js";
import { roleLabel } from "../roles.js";
import { isUrgent, PRIORITIES } from "../lib/constants.js";

/* ------------------------------------------------------------------ */
/* Small shared pieces                                                  */
/* ------------------------------------------------------------------ */
export const Logo = ({ size = 30 }) => (
  <img src="/logo.png" alt="PM-Yangkhor" style={{ width: size, height: size, objectFit: "contain", flexShrink: 0 }} />
);

export const AgendaOwnerContext = React.createContext(null);

export const ViewerContext = React.createContext({ viewerId: null, membersById: new Map() });

// Shared across all <Avatar> instances so the same person's photo is only
// fetched once per session, however many task cards/avatars show them.
const avatarUrlCache = new Map();

const useAvatarPhoto = (member) => {
  const [url, setUrl] = useState(() => (member?.avatarUrl && avatarUrlCache.get(member.id)) || null);
  useEffect(() => {
    if (!member?.avatarUrl) { setUrl(null); return; }
    if (avatarUrlCache.has(member.id)) { setUrl(avatarUrlCache.get(member.id)); return; }
    let cancelled = false;
    api.getAvatarBlobUrl(member.id)
      .then((blobUrl) => { avatarUrlCache.set(member.id, blobUrl); if (!cancelled) setUrl(blobUrl); })
      .catch(() => { avatarUrlCache.set(member.id, null); });
    return () => { cancelled = true; };
  }, [member?.id, member?.avatarUrl]);
  return url;
};

// Call after a fresh avatar upload so every Avatar on screen picks up the new photo.
export const invalidateAvatarCache = (userId) => { avatarUrlCache.delete(userId); };

export const Avatar = ({ member, size = 28 }) => {
  const photoUrl = useAvatarPhoto(member);
  return (
    <span
      className="tfh-avatar"
      title={member ? `${member.name}${member.role && member.role !== "member" ? ` · ${roleLabel(member.role)}` : ""}` : "Assigned to someone no longer on the team"}
      style={{ width: size, height: size, background: member?.color || "var(--raised)", border: member ? undefined : "1px dashed var(--text-faint)", fontSize: size * 0.4, overflow: "hidden" }}
    >
      {photoUrl ? (
        <img src={photoUrl} alt={member.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : member ? (
        member.initials
      ) : (
        <UserX size={size * 0.55} color="var(--text-faint)" />
      )}
      {member?.role === "pm" && (
        <BadgeCheck size={size * 0.42} color="var(--accent-ink)" fill="var(--accent)" style={{ position: "absolute", top: -size * 0.32, right: -size * 0.12 }} />
      )}
      {member?.role === "admin" && (
        <Shield size={size * 0.4} color="#12141c" fill="var(--stage-done)" style={{ position: "absolute", top: -size * 0.3, right: -size * 0.14 }} />
      )}
    </span>
  );
};

export const PriorityChip = ({ level }) => {
  if (!isUrgent(level)) return null;
  const p = PRIORITIES.high;
  return (
    <span className="tfh-chip" style={{ background: `${p.color}1E`, color: p.color, borderColor: `${p.color}40` }}>
      <Flag size={11} /> Urgent
    </span>
  );
};

export const Spinner = ({ size = 22 }) => <Loader2 className="tfh-pulse" size={size} color="var(--text-faint)" />;

// Full-screen loader: the Yangkhor medallion as a 3D coin. The edge is a
// stack of thin discs, so it has real thickness when it turns side-on.
const COIN_EDGE = Array.from({ length: 11 }, (_, i) => i - 5);

export const LogoLoader = ({ label = "Loading…" }) => (
  <div className="pmy-loader" role="status" aria-live="polite">
    <div className="pmy-coin-stage">
      <div className="pmy-coin">
        {COIN_EDGE.map((z) => <span key={z} className="pmy-coin-edge" style={{ transform: `translateZ(${z}px)` }} />)}
        <span className="pmy-coin-face front"><img src="/logo.png" alt="" draggable="false" /></span>
        <span className="pmy-coin-face back"><img src="/logo.png" alt="" draggable="false" /></span>
      </div>
      <span className="pmy-coin-shadow" />
    </div>
    <span className="pmy-loader-label">{label}</span>
  </div>
);
