import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";

// Why you're seeing the sign-in page, when it wasn't your choice.
const SIGNED_OUT_MESSAGE = {
  idle: (m) => `You were signed out after ${m ? `${m} minute${m === 1 ? "" : "s"}` : "a while"} without activity. Sign in to pick up where you left off.`,
  expired: () => "Your session has ended. Please sign in again.",
  revoked: () => "You were signed out from another device or by an administrator.",
  password: () => "Your password was changed. Sign in with the new password.",
  logout: () => "You've signed out.",
};

export default function Login() {
  const { login, signedOut } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await login(email, password);
      navigate("/");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <form onSubmit={submit} className="tfh-card tfh-fade-in" style={{ width: "100%", maxWidth: 380, padding: 28 }}>
        {/* The logo goes back to the public landing page, like Plane's. */}
        <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 22 }}>
          <Link to="/" style={{ display: "flex", alignItems: "center", gap: 9, color: "inherit", textDecoration: "none" }} title="Back to the home page">
            <img src="/logo.png" alt="PM-Yangkhor" style={{ width: 36, height: 36, objectFit: "contain" }} />
            <span className="tfh-display" style={{ fontSize: 19, fontWeight: 600 }}>PM-Yangkhor</span>
          </Link>
          <Link to="/" style={{ marginLeft: "auto", fontSize: 12, color: "var(--text-dim)" }}>← Home</Link>
        </div>

        <div className="tfh-display" style={{ fontSize: 22, fontWeight: 600, marginBottom: 4 }}>Welcome back</div>
        <div style={{ fontSize: 13, color: "var(--text-dim)", marginBottom: 20 }}>Sign in to see what's assigned to you.</div>

        {signedOut && SIGNED_OUT_MESSAGE[signedOut.reason] && (
          <div role="status" className={`pmy-signed-out ${signedOut.reason === "logout" ? "neutral" : ""}`}>{SIGNED_OUT_MESSAGE[signedOut.reason](signedOut.idleMinutes)}</div>
        )}

        <label className="tfh-label" htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="username" className="tfh-input" value={email} onChange={(e) => setEmail(e.target.value)} style={{ marginBottom: 14 }} required />

        <label className="tfh-label" htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" className="tfh-input" value={password} onChange={(e) => setPassword(e.target.value)} style={{ marginBottom: 8 }} required />

        <div style={{ textAlign: "right", marginBottom: 18 }}>
          <Link to="/forgot-password" style={{ fontSize: 12, color: "var(--text-dim)" }}>Forgot password?</Link>
        </div>

        {error && <div style={{ fontSize: 12.5, color: "var(--pri-high)", marginBottom: 14 }}>{error}</div>}

        <button className="tfh-btn tfh-btn-accent" style={{ width: "100%", padding: "10px 14px" }} disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>

        <div style={{ textAlign: "center", fontSize: 12.5, color: "var(--text-dim)", marginTop: 16 }}>
          New here? <Link to="/register" style={{ color: "var(--accent)" }}>Create an account</Link>
        </div>
      </form>
    </div>
  );
}
