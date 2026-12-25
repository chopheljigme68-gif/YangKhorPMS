const { Server } = require("socket.io");
const { getWorkspacesForUser, getMembership } = require("./db");

let io = null;

function initSocket(httpServer, corsOrigin) {
  io = new Server(httpServer, {
    cors: { origin: corsOrigin, credentials: true },
  });

  // Same checks as the REST API: a valid access token with a live session.
  // Required lazily: auth.js -> db.js, and routes require this module early.
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error("unauthorized"));
      const { verifyAccessToken } = require("./auth");
      const result = await verifyAccessToken(token);
      if (!result.user) {
        const err = new Error("unauthorized");
        err.data = { code: result.code };
        return next(err);
      }
      socket.data.userId = result.user.id;
      socket.data.sessionId = result.session.id;
      socket.data.isSuperAdmin = Boolean(result.user.isPlatformAdmin);
      next();
    } catch (err) {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", async (socket) => {
    socket.join(`user:${socket.data.userId}`);
    socket.join(`session:${socket.data.sessionId}`);

    // Join a room per workspace this user actually belongs to — this is
    // what keeps realtime events from leaking across projects.
    try {
      const workspaces = await getWorkspacesForUser(socket.data.userId, { includeAll: socket.data.isSuperAdmin });
      workspaces.forEach((w) => socket.join(`workspace:${w.id}`));
    } catch (err) {
      console.error("Failed to join workspace rooms for socket", err);
    }

    socket.on("workspace:join", async (workspaceId) => {
      if (typeof workspaceId !== "string") return;
      try {
        if (socket.data.isSuperAdmin || (await getMembership(workspaceId, socket.data.userId))) {
          socket.join(`workspace:${workspaceId}`);
        }
      } catch { /* not joined */ }
    });
  });

  return io;
}

function getIO() {
  if (!io) throw new Error("Socket.io not initialized yet");
  return io;
}

// Tell the browsers on these sessions they're signed out, then drop their
// sockets.
function endSessions(sessionIds, reason) {
  if (!io || !sessionIds?.length) return;
  for (const id of sessionIds) {
    const room = io.sockets.adapter.rooms.get(`session:${id}`);
    for (const socketId of room ? [...room] : []) {
      const socket = io.sockets.sockets.get(socketId);
      if (!socket) continue;
      socket.emit("session:ended", { reason });
      socket.disconnect(true);
    }
  }
}

module.exports = { initSocket, getIO, endSessions };
