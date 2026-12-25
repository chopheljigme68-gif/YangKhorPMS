const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const {
  getUserByEmail, createUser, getUserById, updateUserPassword, ensurePlatformAdminFromEnv,
  createPasswordReset, getValidPasswordReset, consumePasswordReset,
  getPendingInvitesForEmail, acceptInvite, getSession, revokeSession, revokeUserSessions, listUserSessions,
} = require("../db");
const { authenticate } = require("../auth");
const { CONFIG, CSRF_HEADER, SessionEnded, startSession, refreshSession, readCookie, clearCookie, throttle } = require("../session");
const { endSessions } = require("../socket");
const { sendPasswordResetEmail } = require("../utils/mailer");
const { formatName } = require("../utils/names");

const router = express.Router();

const { publicUser } = require("../utils/publicUser");
const DUMMY_HASH = bcrypt.hashSync("no-such-account", 10);
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

router.post("/register", async (req, res, next) => {
  try {
    const { name, email, password, title } = req.body || {};
    const cleanName = formatName(name || "");
    if (!cleanName) return res.status(400).json({ error: "Name is required" });
    if (cleanName.length > 80) return res.status(400).json({ error: "Name is too long" });
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "Valid email is required" });
    if (!password || password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });
    if (await getUserByEmail(email)) return res.status(409).json({ error: "An account with this email already exists" });

    const passwordHash = bcrypt.hashSync(password, 8);
    let user = await createUser({ name: cleanName, email: email.toLowerCase(), passwordHash, defaultTitle: title?.trim() || null });
    user = await ensurePlatformAdminFromEnv(user);

    // Auto-accept any pending workspace invites sent to this email before they signed up.
    const invites = await getPendingInvitesForEmail(user.email);
    for (const invite of invites) await acceptInvite(invite.id, user.id);

    res.status(201).json({ ...(await startSession(req, res, user)), user: publicUser(user), joinedWorkspaces: invites.length });
  } catch (err) { next(err); }
});

router.post("/login", async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const key = String(email || "").trim().toLowerCase();
    const wait = throttle.blocked(req.ip, key);
    if (wait) {
      res.set("Retry-After", String(wait));
      return res.status(429).json({ error: `Too many sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute${wait > 60 ? "s" : ""}.` });
    }
    let user = await getUserByEmail(email || "");
    // Same answer, and the same bcrypt cost, whether or not the account exists.
    const ok = bcrypt.compareSync(password || "", user ? user.passwordHash : DUMMY_HASH);
    if (!user || !ok) {
      throttle.fail(req.ip, key);
      return res.status(401).json({ error: "Invalid email or password" });
    }
    throttle.succeed(req.ip, key);
    user = await ensurePlatformAdminFromEnv(user);
    res.json({ ...(await startSession(req, res, user)), user: publicUser(user) });
  } catch (err) { next(err); }
});

router.get("/me", authenticate, async (req, res, next) => {
  try {
    const user = await ensurePlatformAdminFromEnv(req.user);
    res.json({ user: publicUser(user) });
  } catch (err) { next(err); }
});

// The refresh cookie -> a new access token. Body: { idleMs } — how long the
// user has been idle in this browser, so a refresh made by a background
// request can't keep an abandoned session alive.
router.post("/refresh", async (req, res, next) => {
  if (req.get(CSRF_HEADER) !== "1") return res.status(403).json({ error: "Missing session header" });
  try {
    const { user: userId, payload } = await refreshSession(req, res, req.body?.idleMs);
    let user = await getUserById(userId);
    if (!user) throw new SessionEnded("revoked", "User no longer exists");
    user = await ensurePlatformAdminFromEnv(user);
    res.json({ ...payload, user: publicUser(user) });
  } catch (err) {
    if (err instanceof SessionEnded) {
      clearCookie(res);
      return res.status(401).json({ error: err.message, code: err.code });
    }
    next(err);
  }
});

// Sign out this browser. Works with the cookie alone, so it still ends the
// session when the access token has already expired.
router.post("/logout", async (req, res, next) => {
  if (req.get(CSRF_HEADER) !== "1") return res.status(403).json({ error: "Missing session header" });
  try {
    const raw = readCookie(req);
    const sessionId = raw && raw.includes(".") ? raw.slice(0, raw.indexOf(".")) : null;
    if (sessionId && /^[0-9a-f-]{36}$/i.test(sessionId)) {
      const reason = req.body?.reason === "idle" ? "idle" : "logout";
      await revokeSession(sessionId, reason);
      endSessions([sessionId], reason);
    }
    clearCookie(res);
    res.status(204).end();
  } catch (err) { next(err); }
});

// Where you're signed in.
const describeAgent = (ua = "") => {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
};
router.get("/sessions", authenticate, async (req, res, next) => {
  try {
    const sessions = (await listUserSessions(req.user.id)).map((s) => ({
      id: s.id, device: describeAgent(s.userAgent), ip: s.ip, createdAt: s.createdAt, lastActiveAt: s.lastActiveAt,
      current: s.id === req.sessionId,
    }));
    res.json({ sessions, idleTimeoutMs: CONFIG.idleMs });
  } catch (err) { next(err); }
});

router.delete("/sessions/:sessionId", authenticate, async (req, res, next) => {
  try {
    const session = /^[0-9a-f-]{36}$/i.test(req.params.sessionId) ? await getSession(req.params.sessionId) : null;
    if (!session || session.userId !== req.user.id) return res.status(404).json({ error: "Session not found" });
    if (session.id === req.sessionId) return res.status(400).json({ error: "Use Sign out to end this session" });
    await revokeSession(session.id, "revoked");
    endSessions([session.id], "revoked");
    res.status(204).end();
  } catch (err) { next(err); }
});

router.post("/sessions/revoke-others", authenticate, async (req, res, next) => {
  try {
    const ids = await revokeUserSessions(req.user.id, "revoked", req.sessionId);
    endSessions(ids, "revoked");
    res.json({ revoked: ids.length });
  } catch (err) { next(err); }
});

// Always responds the same way whether or not the email exists, so this
// endpoint can't be used to enumerate registered accounts.
router.post("/forgot-password", async (req, res, next) => {
  try {
    const { email } = req.body || {};
    const generic = { message: "If that email has an account, a reset link is on its way." };
    if (!email) return res.json(generic);

    const user = await getUserByEmail(email);
    if (user) {
      const rawToken = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
      await createPasswordReset({ userId: user.id, tokenHash: hashToken(rawToken), expiresAt });

      const base = process.env.APP_URL || "http://localhost:5173";
      const resetUrl = `${base}/reset-password?token=${rawToken}`;
      await sendPasswordResetEmail({ to: user.email, resetUrl });
    }
    res.json(generic);
  } catch (err) { next(err); }
});

router.post("/reset-password", async (req, res, next) => {
  try {
    const { token, password } = req.body || {};
    if (!token) return res.status(400).json({ error: "Missing reset token" });
    if (!password || password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });

    const reset = await getValidPasswordReset(hashToken(token));
    if (!reset) return res.status(400).json({ error: "This reset link is invalid or has expired. Request a new one." });

    const passwordHash = bcrypt.hashSync(password, 8);
    await updateUserPassword(reset.userId, passwordHash);
    await consumePasswordReset(reset.id);

    // A reset ends every existing session (the old password may be known).
    endSessions(await revokeUserSessions(reset.userId, "password_reset"), "password");
    const user = await getUserById(reset.userId);
    res.json({ ...(await startSession(req, res, user)), user: publicUser(user) });
  } catch (err) { next(err); }
});

module.exports = router;