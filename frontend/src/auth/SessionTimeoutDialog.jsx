import React, { useEffect, useRef, useState } from "react";
import { session } from "./session.js";

const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// "You'll be signed out soon": shown before the idle limit, in every tab.
// Moving the mouse doesn't dismiss it; the user chooses.
export default function SessionTimeoutDialog({ onSignOut }) {
  const [deadline, setDeadline] = useState(() => session.warningDeadline());
  const [now, setNow] = useState(Date.now());
  const stayRef = useRef(null);

  useEffect(() => session.subscribe((e) => { if (e.type === "warning") setDeadline(e.deadline); }), []);
  useEffect(() => {
    if (!deadline) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 250);
    stayRef.current?.focus();
    return () => clearInterval(t);
  }, [deadline]);

  if (!deadline) return null;
  const left = deadline - now;
  return (
    <div className="pmy-session-backdrop">
      <div className="pmy-session-dialog tfh-card" role="alertdialog" aria-modal="true" aria-labelledby="pmy-session-title" aria-describedby="pmy-session-desc"
        onKeyDown={(e) => { if (e.key === "Escape") session.stayActive(); }}>
        <div id="pmy-session-title" className="pmy-session-title">Are you still there?</div>
        <p id="pmy-session-desc" className="pmy-session-text">
          For your security you'll be signed out in <strong className="tfh-mono" aria-live="off">{mmss(left)}</strong> because there's been no activity.
        </p>
        <div className="pmy-session-bar" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, (left / (session.config()?.warnBeforeMs || 60000)) * 100))}%` }} /></div>
        <div className="pmy-session-actions">
          <button type="button" className="tfh-btn tfh-btn-ghost" onClick={onSignOut}>Sign out</button>
          <button type="button" ref={stayRef} className="tfh-btn tfh-btn-accent" onClick={() => session.stayActive()}>Stay signed in</button>
        </div>
      </div>
    </div>
  );
}
