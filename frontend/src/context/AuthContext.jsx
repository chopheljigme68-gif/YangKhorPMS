import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../api";
import { connectSocket, disconnectSocket } from "../socket";
import { session } from "../auth/session.js";
import SessionTimeoutDialog from "../auth/SessionTimeoutDialog.jsx";

const AuthContext = createContext(null);

// Where you were (workspace, project, view) is kept after an automatic
// sign-out so signing back in returns you there; a deliberate sign-out
// clears it.
const clearPlace = () => {
  for (const key of ["tfh_workspace_id", "tfh_project_id", "tfh_view"]) {
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
  }
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Why the last session ended, for the sign-in page: idle | expired |
  // revoked | password | logout.
  const [signedOut, setSignedOut] = useState(null);

  const resume = useCallback(async () => {
    const data = await session.restore();
    if (data?.user) {
      setUser(data.user);
      setSignedOut(null);
      connectSocket();
    }
    return data;
  }, []);

  useEffect(() => { resume().finally(() => setLoading(false)); }, [resume]);

  useEffect(() => session.subscribe((event) => {
    if (event.type === "ended") {
      disconnectSocket();
      if (event.reason === "logout") clearPlace();
      setUser(null);
      setSignedOut({ reason: event.reason, idleMinutes: Math.round((event.idleTimeoutMs || 0) / 60000) });
    } else if (event.type === "signedInElsewhere") {
      resume(); // signed in from another tab
    }
  }), [resume]);

  const begin = (data) => {
    session.start(data);
    setUser(data.user);
    setSignedOut(null);
    connectSocket();
  };

  const login = async (email, password) => begin(await api.login({ email, password }));
  const register = async (name, email, password, title) => begin(await api.register({ name, email, password, title }));
  const logout = async () => {
    await session.signOut(); // fires "ended" with reason logout
  };

  return (
    <AuthContext.Provider value={{ user, setUser, loading, login, register, logout, begin, signedOut, clearSignedOut: () => setSignedOut(null) }}>
      {children}
      {user && <SessionTimeoutDialog onSignOut={logout} />}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
