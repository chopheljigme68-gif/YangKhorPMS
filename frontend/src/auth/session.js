// The browser side of sign-in sessions.
//
// - The access token lives in memory only (never localStorage), so a script
//   injected into the page can't lift a long-lived credential. A refresh
//   cookie (httpOnly, set by the server) brings it back after a reload.
// - Activity is tracked across every open tab: working in one tab keeps the
//   others signed in, and signing out in one signs out all of them.
// - After `idleTimeoutMs` without activity the session ends, with a
//   warning `warnBeforeMs` beforehand. Timing uses wall-clock timestamps, so
//   a laptop that slept through the deadline signs out the moment it wakes.
// - Only one tab refreshes at a time (Web Locks) and shares the new token
//   with the others (BroadcastChannel).
//
// Server limits come back with every sign-in and refresh; nothing here is
// the source of truth for them.

import { API_URL } from "../lib/apiUrl.js";
const ACTIVITY_KEY = "pmy.session.lastActivity";
const SIGNED_OUT_KEY = "pmy.session.signedOut"; // cross-tab sign-out signal for browsers without BroadcastChannel
const REFRESH_AHEAD_MS = 60_000; // refresh this long before the token expires
const ACTIVITY_WRITE_MS = 1_000; // how often activity is written for other tabs
const TICK_MS = 1_000;

const listeners = new Set();
const emit = (event) => listeners.forEach((fn) => { try { fn(event); } catch { /* a listener's problem */ } });

let token = null;
let tokenExpiresAt = 0;
let config = null; // { idleTimeoutMs, warnBeforeMs, expiresAt }
let signedIn = false;
let lastActivity = Date.now();
let lastActivityWritten = 0;
let lastRefreshAt = 0;
let warning = null; // { deadline } while the "you'll be signed out" dialog is up
let inflight = null;
let ticker = null;

const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("pmy-session") : null;
const post = (msg) => { try { channel?.postMessage(msg); } catch { /* closed */ } };

const sharedActivity = () => {
  let stored = 0;
  try { stored = Number(localStorage.getItem(ACTIVITY_KEY)) || 0; } catch { /* storage blocked */ }
  return Math.max(lastActivity, stored);
};
// Throttled, with a trailing write, so every tab sees the same last
// activity within a second and they all warn and sign out together.
let trailingWrite = null;
const writeActivity = (force = false) => {
  const now = Date.now();
  if (!force && now - lastActivityWritten < ACTIVITY_WRITE_MS) {
    if (!trailingWrite) trailingWrite = setTimeout(() => { trailingWrite = null; writeActivity(true); }, ACTIVITY_WRITE_MS - (now - lastActivityWritten));
    return;
  }
  clearTimeout(trailingWrite);
  trailingWrite = null;
  lastActivityWritten = now;
  try { localStorage.setItem(ACTIVITY_KEY, String(lastActivity)); } catch { /* storage blocked */ }
};

// Called for real user input. Ignored while the warning is up: the user has
// to choose "Stay signed in", so a stray mouse nudge doesn't count.
function markActive({ explicit = false } = {}) {
  if (!signedIn || (warning && !explicit)) return;
  lastActivity = Date.now();
  writeActivity(explicit);
}

function apply(data) {
  token = data.token;
  tokenExpiresAt = data.tokenExpiresAt || Date.now() + 4 * 60_000;
  if (data.session) config = data.session;
  lastRefreshAt = Date.now();
  if (!signedIn) {
    signedIn = true;
    lastActivity = Date.now();
    writeActivity(true);
    startTicker();
  }
}

async function callRefresh() {
  const res = await fetch(`${API_URL}/api/auth/refresh`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-PMY-Session": "1" },
    body: JSON.stringify({ idleMs: Math.max(0, Date.now() - sharedActivity()) }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  return { ok: res.ok, status: res.status, data };
}

// A new access token from the refresh cookie. Resolves to the server's
// response (with the user) or null when there's no session any more.
// Network trouble rejects without signing out.
function refresh({ force = false } = {}) {
  if (inflight) return inflight;
  const run = async () => {
    // Another tab may have refreshed while this one waited for the lock.
    if (!force && token && tokenExpiresAt - Date.now() > REFRESH_AHEAD_MS) return { token, tokenExpiresAt, session: config };
    const { ok, status, data } = await callRefresh();
    if (ok && data?.token) {
      apply(data);
      post({ type: "token", token: data.token, tokenExpiresAt: data.tokenExpiresAt, session: data.session });
      emit({ type: "refreshed", data });
      return data;
    }
    if (status === 401) {
      if (signedIn) end(data?.code === "idle" ? "idle" : data?.code === "expired" ? "expired" : "revoked", { tellServer: false });
      return null;
    }
    throw new Error(data?.error || `Couldn't refresh your session (${status})`);
  };
  const locked = navigator.locks?.request ? () => navigator.locks.request("pmy-session-refresh", run) : run;
  inflight = locked().finally(() => { inflight = null; });
  return inflight;
}

// A token that's good for at least a few more seconds, refreshing if needed.
async function getValidToken() {
  if (!signedIn) return null;
  if (token && tokenExpiresAt - Date.now() > 10_000) return token;
  const data = await refresh();
  return data ? token : null;
}

function end(reason, { tellServer = true, broadcast = true } = {}) {
  const wasSignedIn = signedIn;
  signedIn = false;
  token = null;
  tokenExpiresAt = 0;
  warning = null;
  stopTicker();
  if (tellServer) {
    // keepalive: still sent if the page is closing.
    fetch(`${API_URL}/api/auth/logout`, {
      method: "POST", credentials: "include", keepalive: true,
      headers: { "Content-Type": "application/json", "X-PMY-Session": "1" },
      body: JSON.stringify({ reason }),
    }).catch(() => { /* offline: the server's idle limit ends it anyway */ });
  }
  if (broadcast) {
    post({ type: "ended", reason });
    try { localStorage.setItem(SIGNED_OUT_KEY, `${Date.now()}:${reason}`); } catch { /* storage blocked */ }
  }
  if (wasSignedIn) emit({ type: "ended", reason, idleTimeoutMs: config?.idleTimeoutMs });
}

function tick() {
  if (!signedIn || !config) return;
  const now = Date.now();
  const idle = now - sharedActivity();
  if (config.expiresAt && now >= config.expiresAt) return end("expired");
  if (idle >= config.idleTimeoutMs) return end("idle");
  if (idle >= config.idleTimeoutMs - config.warnBeforeMs) {
    const deadline = sharedActivity() + config.idleTimeoutMs;
    if (!warning || warning.deadline !== deadline) {
      warning = { deadline };
      emit({ type: "warning", deadline });
    }
  } else if (warning) {
    warning = null; // activity in another tab
    emit({ type: "warning", deadline: null });
  }
  // Keep the token fresh while the user is around; let it lapse when idle.
  if (tokenExpiresAt - now < REFRESH_AHEAD_MS && sharedActivity() > lastRefreshAt - 1000 && !inflight) {
    refresh().catch(() => { /* retried next tick */ });
  }
}

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"];
let lastMove = 0;
const onActivity = () => markActive();
const onMove = () => { const now = Date.now(); if (now - lastMove > 1000) { lastMove = now; markActive(); } };
const onVisible = () => { if (document.visibilityState === "visible") tick(); };

function startTicker() {
  if (ticker) return;
  ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, onActivity, { passive: true, capture: true }));
  window.addEventListener("mousemove", onMove, { passive: true });
  document.addEventListener("visibilitychange", onVisible);
  ticker = setInterval(tick, TICK_MS);
}
function stopTicker() {
  ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, onActivity, { capture: true }));
  window.removeEventListener("mousemove", onMove);
  document.removeEventListener("visibilitychange", onVisible);
  clearInterval(ticker);
  ticker = null;
}

// Messages from the other tabs.
const onMessage = (msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "token" && signedIn) {
    token = msg.token; tokenExpiresAt = msg.tokenExpiresAt; if (msg.session) config = msg.session; lastRefreshAt = Date.now();
  } else if (msg.type === "ended" && signedIn) {
    end(msg.reason, { tellServer: false, broadcast: false });
  } else if (msg.type === "signedIn" && !signedIn) {
    emit({ type: "signedInElsewhere" });
  }
};
if (channel) channel.onmessage = (e) => onMessage(e.data);
window.addEventListener("storage", (e) => {
  if (e.key === SIGNED_OUT_KEY && e.newValue && signedIn && !channel) end(e.newValue.split(":")[1] || "revoked", { tellServer: false, broadcast: false });
});

// Clean up the token older builds kept in localStorage.
try { localStorage.removeItem("tfh_token"); } catch { /* storage blocked */ }

export const session = {
  /** On page load: resume from the refresh cookie. Resolves to the server's data (with user) or null. */
  async restore() {
    try { return await refresh({ force: true }); } catch { return null; }
  },
  /** After sign-in, registration or a password reset. */
  start(data) {
    apply(data);
    post({ type: "signedIn" });
  },
  /** A new token for this session (after a password change). */
  replaceToken(data) {
    token = data.token;
    tokenExpiresAt = data.tokenExpiresAt || Date.now() + 4 * 60_000;
    post({ type: "token", token, tokenExpiresAt, session: config });
  },
  getToken: () => token,
  getValidToken,
  refresh,
  /** "Stay signed in" on the warning. */
  stayActive() {
    markActive({ explicit: true });
    warning = null;
    emit({ type: "warning", deadline: null });
    refresh({ force: true }).catch(() => {});
  },
  /** The user chose to sign out. Waits for the server so the cookie is gone. */
  async signOut() {
    const pending = fetch(`${API_URL}/api/auth/logout`, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", "X-PMY-Session": "1" }, body: JSON.stringify({ reason: "logout" }),
    }).catch(() => {});
    end("logout", { tellServer: false });
    await pending;
  },
  /** The server says this session is over (401 on a request, socket notice). */
  ended(reason) { if (signedIn) end(reason, { tellServer: false }); },
  isSignedIn: () => signedIn,
  config: () => config,
  warningDeadline: () => warning?.deadline || null,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
