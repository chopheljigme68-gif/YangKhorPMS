// Sign-in sessions: short-lived access tokens, a rotating refresh cookie,
// idle and absolute timeouts. The server is the source of truth for every
// limit; the browser is told them so it can warn before signing out.
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { createSession, getSession, rotateSession, revokeSession, purgeOldSessions } = require("./db");

const minutes = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const CONFIG = {
  idleMs: minutes("SESSION_IDLE_MINUTES", 15) * 60_000,
  absoluteMs: minutes("SESSION_MAX_HOURS", 12) * 3_600_000,
  warnMs: minutes("SESSION_WARN_SECONDS", 60) * 1000,
  accessTtlMs: 5 * 60_000,
  rotationGraceMs: 60_000,
};
const COOKIE = "pmy_session";
const COOKIE_PATH = "/api/auth";
const secureCookie = () => (process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === "true" : (process.env.APP_URL || "").startsWith("https://"));
// Custom header on refresh/sign-out. A cross-site page can't send it without
// a CORS preflight, which only CORS_ORIGIN passes.
const CSRF_HEADER = "x-pmy-session";

const hash = (secret) => crypto.createHash("sha256").update(secret).digest("hex");
const sameHash = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const newSecret = () => crypto.randomBytes(32).toString("base64url");

function signAccessToken(userId, sessionId) {
  return jwt.sign({ id: userId, sid: sessionId, iatMs: Date.now() }, process.env.JWT_SECRET, { expiresIn: Math.floor(CONFIG.accessTtlMs / 1000) });
}

function readCookie(req) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function setCookie(res, value, expiresAt) {
  const parts = [`${COOKIE}=${encodeURIComponent(value)}`, `Path=${COOKIE_PATH}`, "HttpOnly", "SameSite=Strict", `Expires=${new Date(expiresAt).toUTCString()}`];
  if (secureCookie()) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}
function clearCookie(res) {
  const parts = [`${COOKIE}=`, `Path=${COOKIE_PATH}`, "HttpOnly", "SameSite=Strict", "Expires=Thu, 01 Jan 1970 00:00:00 GMT"];
  if (secureCookie()) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}

// What the browser gets after sign-in or a refresh.
function sessionPayload(session, userId) {
  return {
    token: signAccessToken(userId, session.id),
    tokenExpiresAt: Date.now() + CONFIG.accessTtlMs,
    session: {
      id: session.id,
      idleTimeoutMs: CONFIG.idleMs,
      warnBeforeMs: CONFIG.warnMs,
      expiresAt: new Date(session.expiresAt).getTime(),
    },
  };
}

// New session for a user who just proved who they are.
async function startSession(req, res, user) {
  const secret = newSecret();
  const session = await createSession({
    userId: user.id, refreshHash: hash(secret), userAgent: req.get("user-agent"), ip: req.ip, expiresAt: new Date(Date.now() + CONFIG.absoluteMs),
  });
  setCookie(res, `${session.id}.${secret}`, session.expiresAt);
  purgeOldSessions().catch(() => {}); // housekeeping, never blocks sign-in
  return sessionPayload(session, user.id);
}

class SessionEnded extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const MESSAGES = {
  missing: "You're not signed in.",
  idle: "You were signed out after a period of inactivity.",
  expired: "Your session has ended. Please sign in again.",
  revoked: "You were signed out.",
};

// Exchange the refresh cookie for a new access token (and a new secret).
// idleMs: how long the user has been idle, as the browser saw it.
async function refreshSession(req, res, idleMs) {
  const raw = readCookie(req);
  const dot = raw ? raw.indexOf(".") : -1;
  const sessionId = dot > 0 ? raw.slice(0, dot) : null;
  const secret = dot > 0 ? raw.slice(dot + 1) : null;
  if (!sessionId || !secret || !/^[0-9a-f-]{36}$/i.test(sessionId)) throw new SessionEnded("missing", MESSAGES.missing);
  const session = await getSession(sessionId);
  if (!session) throw new SessionEnded("missing", MESSAGES.missing);
  if (session.revokedAt) throw new SessionEnded(session.revokedReason === "idle" ? "idle" : session.revokedReason === "expired" ? "expired" : "revoked", MESSAGES[session.revokedReason] || MESSAGES.revoked);

  const now = Date.now();
  if (new Date(session.expiresAt).getTime() <= now) {
    await revokeSession(session.id, "expired");
    throw new SessionEnded("expired", MESSAGES.expired);
  }
  // The later of the server's record and what the browser reports.
  const reportedActive = now - Math.max(0, Math.min(Number(idleMs) || 0, CONFIG.absoluteMs));
  const lastActive = Math.max(new Date(session.lastActiveAt).getTime(), reportedActive);
  if (now - lastActive > CONFIG.idleMs) {
    await revokeSession(session.id, "idle");
    throw new SessionEnded("idle", MESSAGES.idle);
  }

  const presented = hash(secret);
  if (sameHash(presented, session.refreshHash)) {
    const next = newSecret();
    const rotated = await rotateSession(session.id, {
      fromHash: session.refreshHash, toHash: hash(next), graceUntil: new Date(now + CONFIG.rotationGraceMs), lastActiveAt: new Date(lastActive), ip: req.ip,
    });
    if (rotated) {
      setCookie(res, `${session.id}.${next}`, rotated.expiresAt);
      return { user: session.userId, payload: sessionPayload(rotated, session.userId) };
    }
    // Lost a race with another tab: fall through to the grace check below.
  }
  const fresh = await getSession(session.id);
  if (fresh && !fresh.revokedAt && sameHash(presented, fresh.prevRefreshHash) && fresh.prevValidUntil && new Date(fresh.prevValidUntil).getTime() > now) {
    // Another tab rotated a moment ago; its new cookie is already in the
    // browser. Hand out an access token without rotating again.
    return { user: fresh.userId, payload: sessionPayload(fresh, fresh.userId) };
  }
  // An old secret replayed after the grace window: assume it was stolen.
  await revokeSession(session.id, "reuse");
  throw new SessionEnded("revoked", MESSAGES.revoked);
}

// Login throttle: per address+email and per address, in memory (one API
// process). Failed attempts only; a success clears the address+email count.
const WINDOW_MS = 15 * 60_000;
const failures = new Map();
const bump = (key) => {
  const now = Date.now();
  const list = (failures.get(key) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  failures.set(key, list);
};
const count = (key) => (failures.get(key) || []).filter((t) => Date.now() - t < WINDOW_MS).length;
const throttle = {
  blocked(ip, email) {
    const tooMany = count(`e:${ip}:${email}`) >= 10 || count(`i:${ip}`) >= 50;
    if (!tooMany) return 0;
    const oldest = Math.min(...[...(failures.get(`e:${ip}:${email}`) || []), ...(failures.get(`i:${ip}`) || [])].filter((t) => Date.now() - t < WINDOW_MS));
    return Math.max(1, Math.ceil((oldest + WINDOW_MS - Date.now()) / 1000));
  },
  fail(ip, email) { bump(`e:${ip}:${email}`); bump(`i:${ip}`); },
  succeed(ip, email) { failures.delete(`e:${ip}:${email}`); },
};
setInterval(() => { for (const [k, v] of failures) if (!v.some((t) => Date.now() - t < WINDOW_MS)) failures.delete(k); }, WINDOW_MS).unref();

module.exports = {
  CONFIG, CSRF_HEADER, SessionEnded, MESSAGES,
  signAccessToken, startSession, refreshSession, sessionPayload, readCookie, clearCookie, throttle,
};
