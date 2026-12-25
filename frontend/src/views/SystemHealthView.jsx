// System performance.
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api } from "../api.js";
import { getSocket } from "../socket.js";

/* ------------------------------------------------------------------ */
/* System performance — real, measured metrics: API round-trip, DB      */
/* query latency, realtime socket status, backend uptime                */
/* ------------------------------------------------------------------ */
const formatUptime = (seconds) => {
  if (seconds < 60) return `${seconds}s`;
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
};

const speedBand = (ms, fastMax, okMax) => {
  if (ms == null) return { label: "Unreachable", color: "var(--pri-high)", score: 0 };
  if (ms <= fastMax) return { label: "Fast", color: "var(--stage-done)", score: 100 };
  if (ms <= okMax) return { label: "OK", color: "var(--pri-medium)", score: 70 };
  return { label: "Slow", color: "var(--pri-high)", score: 40 };
};

export const SystemHealthView = () => {
  const [health, setHealth] = useState(null);
  const [apiRoundTripMs, setApiRoundTripMs] = useState(null);
  const [checkedAt, setCheckedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const runCheck = async () => {
    setLoading(true);
    setFailed(false);
    const start = performance.now();
    try {
      const data = await api.getHealth();
      setApiRoundTripMs(Math.round(performance.now() - start));
      setHealth(data);
      setCheckedAt(new Date());
    } catch {
      setFailed(true);
      setHealth(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runCheck();
    const interval = setInterval(runCheck, 30000); // refresh every 30s while this tab is open
    return () => clearInterval(interval);
  }, []);

  const apiBand = failed ? speedBand(null, 0, 0) : speedBand(apiRoundTripMs, 300, 800);
  const dbBand = health?.db?.ok ? speedBand(health.db.latencyMs, 50, 200) : speedBand(null, 0, 0);
  const socket = getSocket();
  const realtimeOk = !!socket?.connected;

  const scores = [apiBand.score, dbBand.score, realtimeOk ? 100 : 50];
  const overallPct = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const overallColor = overallPct >= 85 ? "var(--stage-done)" : overallPct >= 60 ? "var(--pri-medium)" : "var(--pri-high)";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="tfh-card" style={{ padding: 28, textAlign: "center" }}>
        <div className="tfh-label" style={{ marginBottom: 10 }}>System Performance</div>
        {loading && !health ? (
          <div style={{ fontSize: 13, color: "var(--text-faint)", padding: "20px 0" }}>Checking…</div>
        ) : (
          <>
            <div style={{ fontSize: 56, fontWeight: 700, color: overallColor, lineHeight: 1 }}>{overallPct}%</div>
            <div style={{ fontSize: 12.5, color: "var(--text-dim)", marginTop: 10 }}>
              {checkedAt ? `Measured just now — checked ${checkedAt.toLocaleTimeString()}, refreshes every 30s` : "Not yet checked"}
            </div>
          </>
        )}
        <button className="tfh-btn tfh-btn-ghost" onClick={runCheck} disabled={loading} style={{ marginTop: 14 }}>
          <RefreshCw size={13} /> {loading ? "Checking…" : "Check now"}
        </button>
      </div>

      <div className="tfh-card" style={{ padding: 20 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 14 }}>Live measurements</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 12.5 }}>API response time</div>
              <div style={{ fontSize: 11, color: "var(--text-faint)" }}>Round-trip from your browser, just now</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: apiBand.color }}>{apiBand.label}</div>
              <div className="tfh-mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>{failed ? "—" : `${apiRoundTripMs}ms`}</div>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 12.5 }}>Database</div>
              <div style={{ fontSize: 11, color: "var(--text-faint)" }}>Real query round-trip, timed on the server</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: dbBand.color }}>{health?.db?.ok ? dbBand.label : "Unreachable"}</div>
              <div className="tfh-mono" style={{ fontSize: 11, color: "var(--text-faint)" }}>{health?.db?.ok ? `${health.db.latencyMs}ms` : "—"}</div>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 12.5 }}>Realtime (live updates)</div>
              <div style={{ fontSize: 11, color: "var(--text-faint)" }}>Whether this browser's socket is connected right now</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: realtimeOk ? "var(--stage-done)" : "var(--pri-medium)" }}>{realtimeOk ? "Connected" : "Disconnected"}</div>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 12.5 }}>Backend uptime</div>
              <div style={{ fontSize: 11, color: "var(--text-faint)" }}>Time since the server process last restarted</div>
            </div>
            <div className="tfh-mono" style={{ fontSize: 13, color: "var(--text-dim)" }}>{health ? formatUptime(health.uptimeSeconds) : "—"}</div>
          </div>
        </div>
      </div>

      {failed && (
        <div className="tfh-card" style={{ padding: 16, borderColor: "var(--pri-high)" }}>
          <div style={{ fontSize: 12.5, color: "var(--pri-high)" }}>Couldn't reach the backend just now — this itself is a real signal something's down, not a display bug.</div>
        </div>
      )}
    </div>
  );
};
