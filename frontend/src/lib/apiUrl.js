// The one place the API address is decided.
// VITE_API_URL=/ means same origin: on Vercel, vercel.json forwards /api to the
// Render API, which keeps the SameSite=Strict session cookie first-party.
export const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:4100").replace(/\/+$/, "");

// Vercel cannot forward websockets, so live updates connect to the API itself.
// The socket signs in with the access token, not the cookie.
export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || API_URL || undefined;
