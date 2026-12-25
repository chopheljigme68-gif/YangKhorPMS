import { io } from "socket.io-client";
import { session } from "./auth/session.js";
import { SOCKET_URL } from "./lib/apiUrl.js";

let socket = null;

export function connectSocket() {
  if (socket) return socket;
  if (!session.getToken()) return null;
  socket = io(SOCKET_URL, {
    // Read at every (re)connect, so a reconnect uses the current token.
    auth: (cb) => cb({ token: session.getToken() }),
    transports: ["websocket", "polling"],
  });
  // The handshake was refused: usually an access token that lapsed while the
  // connection was down. Refresh once and try again; if the session itself
  // is over, the refresh signs out instead.
  socket.on("connect_error", async (err) => {
    if (err?.message !== "unauthorized" || !session.isSignedIn()) return;
    const data = await session.refresh({ force: true }).catch(() => null);
    if (data && socket) socket.connect();
  });
  // Signed out from another device, by an admin, or by a password change.
  socket.on("session:ended", ({ reason } = {}) => session.ended(reason === "password" ? "password" : "revoked"));
  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function getSocket() {
  return socket;
}
