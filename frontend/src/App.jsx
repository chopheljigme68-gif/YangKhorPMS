import React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./context/AuthContext.jsx";
import ForgotPassword from "./pages/ForgotPassword.jsx";
import Login from "./pages/Login.jsx";
import Register from "./pages/Register.jsx";
import ResetPassword from "./pages/ResetPassword.jsx";
import { LogoLoader } from "./components/common.jsx";
import { Workspace } from "./Workspace.jsx";

// The public landing page is only for visitors who aren't signed in, so it
// loads on demand and never weighs down the app for staff.
const Landing = React.lazy(() => import("./pages/Landing.jsx"));

/* ------------------------------------------------------------------ */
/* Root app: auth gate + routes                                          */
/* ------------------------------------------------------------------ */
export default function App() {
  const { user, loading, signedOut } = useAuth();

  if (loading) {
    return (
      <LogoLoader />
    );
  }

  if (!user) {
    return (
      <React.Suspense fallback={<LogoLoader />}>
        <Routes>
          {/* Signed out just now: the sign-in page, with the reason on it. */}
          <Route path="/" element={signedOut ? <Navigate to="/login" replace /> : <Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </React.Suspense>
    );
  }

  // Signed in: /login and /register are where you just were — go home.
  return (
    <Routes>
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/register" element={<Navigate to="/" replace />} />
      <Route path="/*" element={<Workspace />} />
    </Routes>
  );
}