// Session management: cookie, rotation, idle and absolute limits, sign-out,
// revocation, password changes and the login throttle.
// Needs the API running and seeded (npm run seed -- --reset). Writes to the
// database directly to move session clocks, so never point it at production.
import "dotenv/config";
import pg from "pg";
import jwt from "jsonwebtoken";

const BASE = process.env.API_URL || "http://localhost:4100/api";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : false });
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log("FAIL:", msg); } };

// A tiny cookie jar per "browser".
const browser = () => ({ cookie: null });
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).find((c) => c.startsWith("pmy_session="));
async function call(b, method, path, { body, token, csrf = true, ua } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (b?.cookie) headers.Cookie = b.cookie;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (csrf) headers["X-PMY-Session"] = "1";
  if (ua) headers["User-Agent"] = ua;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const set = cookieOf(res);
  if (b && set) b.cookie = set.split(";")[0].endsWith("=") ? null : set.split(";")[0];
  let data = null; try { data = await res.json(); } catch { /* 204 */ }
  return { status: res.status, data, setCookie: set };
}
const login = async (b, email, password, ua) => call(b, "POST", "/auth/login", { body: { email, password }, csrf: false, ua });
const sid = (b) => b.cookie.split("=")[1].split(".")[0];

// ---- sign-in sets a locked-down cookie
const A = browser();
const first = await login(A, "sonam@yangkhor.test", "Member@1234", "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0");
ok(first.status === 200 && first.data.token && first.data.session?.idleTimeoutMs > 0, "login returns token and session limits");
ok(/HttpOnly/.test(first.setCookie) && /SameSite=Strict/.test(first.setCookie) && /Path=\/api\/auth/.test(first.setCookie), "refresh cookie is HttpOnly, SameSite=Strict, scoped to /api/auth");
ok(!JSON.stringify(first.data).includes(A.cookie.split("=")[1]), "the refresh secret never appears in the response body");
ok((await call(A, "GET", "/auth/me", { token: first.data.token })).status === 200, "access token works");

// ---- refresh: needs the header, rotates the secret
ok((await call(A, "POST", "/auth/refresh", { csrf: false })).status === 403, "refresh without the session header is refused (CSRF)");
const cookie1 = A.cookie;
const r1 = await call(A, "POST", "/auth/refresh", { body: { idleMs: 0 } });
ok(r1.status === 200 && r1.data.token && A.cookie !== cookie1, "refresh issues a new token and rotates the cookie");
const old = { cookie: cookie1 };
ok((await call(old, "POST", "/auth/refresh", { body: { idleMs: 0 } })).status === 200, "the previous cookie still works within the grace window (two tabs)");
await pool.query("UPDATE sessions SET prev_valid_until = now() - interval '1 second' WHERE id = $1", [sid(A)]);
const replay = await call({ cookie: cookie1 }, "POST", "/auth/refresh", { body: { idleMs: 0 } });
ok(replay.status === 401 && replay.data.code === "revoked", "an old cookie replayed after the grace window is refused");
ok((await call(A, "POST", "/auth/refresh", { body: { idleMs: 0 } })).status === 401, "...and the whole session is ended (likely stolen)");
ok((await call(A, "GET", "/auth/me", { token: r1.data.token })).data?.code === "session_ended", "...and its access tokens stop working at once");

// ---- idle timeout, enforced by the server
const B = browser();
const b1 = await login(B, "sonam@yangkhor.test", "Member@1234");
ok((await call(B, "POST", "/auth/refresh", { body: { idleMs: 20 * 60_000 } })).status === 200, "a background refresh soon after activity is fine");
await pool.query("UPDATE sessions SET last_active_at = now() - interval '16 minutes' WHERE id = $1", [sid(B)]);
const idle = await call(B, "POST", "/auth/refresh", { body: { idleMs: 16 * 60_000 } });
ok(idle.status === 401 && idle.data.code === "idle", "after 15 idle minutes refresh is refused with code idle");
ok(/Expires=Thu, 01 Jan 1970/.test(idle.setCookie || ""), "...and the cookie is cleared");
ok((await call(null, "GET", "/auth/me", { token: b1.data.token })).data?.code === "session_ended", "...and the access token is dead too");

// A browser that reports recent activity keeps the session alive.
const C = browser();
await login(C, "sonam@yangkhor.test", "Member@1234");
await pool.query("UPDATE sessions SET last_active_at = now() - interval '14 minutes' WHERE id = $1", [sid(C)]);
ok((await call(C, "POST", "/auth/refresh", { body: { idleMs: 5_000 } })).status === 200, "recent activity reported by the browser keeps it alive");

// ---- absolute lifetime
await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = $1", [sid(C)]);
const exp = await call(C, "POST", "/auth/refresh", { body: { idleMs: 0 } });
ok(exp.status === 401 && exp.data.code === "expired", "a session past its absolute lifetime ends");

// ---- expired access token vs ended session
const D = browser();
const d1 = await login(D, "pema@yangkhor.test", "Manager@1234");
const payload = jwt.decode(d1.data.token);
const expiredToken = jwt.sign({ id: payload.id, sid: payload.sid, iatMs: Date.now() - 600_000 }, process.env.JWT_SECRET, { expiresIn: -10 });
ok((await call(null, "GET", "/auth/me", { token: expiredToken })).data?.code === "token_expired", "an expired access token says token_expired (client refreshes)");
const legacy = jwt.sign({ id: payload.id, iatMs: Date.now() }, process.env.JWT_SECRET, { expiresIn: "30d" });
ok((await call(null, "GET", "/auth/me", { token: legacy })).status === 401, "old 30-day tokens (no session) no longer work");

// ---- sign out
const lo = await call(D, "POST", "/auth/logout", { body: {} });
ok(lo.status === 204 && /Expires=Thu, 01 Jan 1970/.test(lo.setCookie || ""), "sign out clears the cookie");
ok((await call(null, "GET", "/auth/me", { token: d1.data.token })).data?.code === "session_ended", "after sign out the access token stops working at once");
ok((await call({ cookie: `pmy_session=${payload.sid}.x` }, "POST", "/auth/refresh", { body: {} })).status === 401, "after sign out the session can't be refreshed");

// ---- where you're signed in
const P1 = browser(), P2 = browser(), P3 = browser();
const p1 = await login(P1, "kinley@yangkhor.test", "Manager@1234", "Mozilla/5.0 (Macintosh; Mac OS X 14) Safari/605.1");
const p2 = await login(P2, "kinley@yangkhor.test", "Manager@1234", "Mozilla/5.0 (Windows NT 10.0) Edg/131.0");
await login(P3, "kinley@yangkhor.test", "Manager@1234");
const list = (await call(P1, "GET", "/auth/sessions", { token: p1.data.token })).data.sessions;
ok(list.length >= 3 && list.filter((s) => s.current).length === 1 && list.some((s) => s.device === "Edge on Windows"), "lists your sessions with device names and marks this one");
const other = list.find((s) => s.id === sid(P2));
ok((await call(P1, "DELETE", `/auth/sessions/${other.id}`, { token: p1.data.token })).status === 204, "signs out another device");
ok((await call(null, "GET", "/auth/me", { token: p2.data.token })).data?.code === "session_ended", "...whose token stops working");
ok((await call(P1, "DELETE", `/auth/sessions/${sid(P1)}`, { token: p1.data.token })).status === 400, "can't revoke the current session that way");
const sonamToken = (await login(browser(), "sonam@yangkhor.test", "Member@1234")).data.token;
ok((await call(null, "DELETE", `/auth/sessions/${sid(P3)}`, { token: sonamToken })).status === 404, "can't touch someone else's session");
const ro = await call(P1, "POST", "/auth/sessions/revoke-others", { token: p1.data.token });
ok(ro.status === 200 && ro.data.revoked >= 1 && (await call(P3, "POST", "/auth/refresh", { body: {} })).status === 401, "sign out everywhere else");
ok((await call(P1, "GET", "/auth/me", { token: p1.data.token })).status === 200, "...keeps this one");

// ---- password change ends the others, keeps this one
const Q1 = browser(), Q2 = browser();
const q1 = await login(Q1, "ugyen@yangkhor.test", "Member@1234");
const q2 = await login(Q2, "ugyen@yangkhor.test", "Member@1234");
const pc = await call(Q1, "POST", "/users/me/password", { token: q1.data.token, body: { currentPassword: "Member@1234", newPassword: "Member@12345" } });
ok(pc.status === 200 && pc.data.token, "password change returns a fresh token");
ok((await call(null, "GET", "/auth/me", { token: pc.data.token })).status === 200 && (await call(Q1, "POST", "/auth/refresh", { body: {} })).status === 200, "...this session carries on");
ok((await call(null, "GET", "/auth/me", { token: q2.data.token })).status === 401 && (await call(Q2, "POST", "/auth/refresh", { body: {} })).status === 401, "...every other session is signed out");
await call(Q1, "POST", "/users/me/password", { token: (await call(Q1, "POST", "/auth/refresh", { body: {} })).data.token, body: { currentPassword: "Member@12345", newPassword: "Member@1234" } });

// ---- an admin resetting someone's password signs them out everywhere
const N = browser();
const n1 = await login(N, "nima@yangkhor.test", "Member@1234");
const karma = (await login(browser(), "karma@yangkhor.test", "Admin@1234")).data.token;
const nimaId = jwt.decode(n1.data.token).id;
const reset = await call(null, "POST", `/superadmin/users/${nimaId}/reset-password`, { token: karma });
ok(reset.status === 200 && (await call(N, "POST", "/auth/refresh", { body: {} })).status === 401, "admin password reset signs the user out");
await pool.query("UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE email = 'tashi@yangkhor.test') WHERE id = $1", [nimaId]);

// ---- login throttle
// An address with no account, so no real user is left locked out.
for (let i = 0; i < 10; i++) await login(browser(), "throttle-check@yangkhor.test", "wrong-password");
const locked = await login(browser(), "throttle-check@yangkhor.test", "whatever");
ok(locked.status === 429 && /Too many sign-in attempts/.test(locked.data.error), "10 failed sign-ins lock that email from this address");
ok((await login(browser(), "tashi@yangkhor.test", "Member@1234")).status === 200, "...other accounts are unaffected");
ok((await login(browser(), "no-such@yangkhor.test", "x")).data.error === (await login(browser(), "tashi@yangkhor.test", "x")).data.error, "unknown email and wrong password get the same answer");

await pool.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
