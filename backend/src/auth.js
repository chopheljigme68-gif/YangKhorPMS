const jwt = require("jsonwebtoken");
const { getUserById, getSession } = require("./db");

// A token issued before the password last changed is refused.
const isStale = (payload, user) => {
  if (!user.passwordChangedAt) return false;
  const changed = new Date(user.passwordChangedAt).getTime();
  return typeof payload.iatMs === "number" ? payload.iatMs < changed : payload.iat < Math.floor(changed / 1000);
};

// Checks an access token: signature, expiry, a live session behind it, and
// an account that still exists. Returns { user, session } or { code, error }.
async function verifyAccessToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return err.name === "TokenExpiredError"
      ? { code: "token_expired", error: "Your sign-in needs refreshing" }
      : { code: "invalid_token", error: "Invalid token" };
  }
  // Tokens from before sessions existed carry no session id: sign in again.
  if (!payload.sid) return { code: "session_ended", error: "Please sign in again." };
  const [user, session] = await Promise.all([getUserById(payload.id), getSession(payload.sid)]);
  if (!user) return { code: "session_ended", error: "User no longer exists" };
  if (!session || session.userId !== user.id || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
    return { code: "session_ended", error: "You were signed out. Please sign in again." };
  }
  if (isStale(payload, user)) return { code: "session_ended", error: "Your password was changed. Please sign in again." };
  return { user, session };
}

async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Missing token", code: "missing_token" });
  try {
    const result = await verifyAccessToken(token);
    if (!result.user) return res.status(401).json({ error: result.error, code: result.code });
    req.user = result.user;
    req.sessionId = result.session.id;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { authenticate, isStale, verifyAccessToken };
