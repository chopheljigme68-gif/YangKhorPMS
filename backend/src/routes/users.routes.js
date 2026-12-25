const express = require("express");
const fs = require("fs");
const path = require("path");
const { getUserById, updateUserAvatar, getUserAvatar, updateUserProfile, updateUserAppearance, updateUserPassword, revokeUserSessions } = require("../db");
const bcrypt = require("bcryptjs");
const { getIO, endSessions } = require("../socket");
const { authenticate } = require("../auth");
const { signAccessToken, CONFIG } = require("../session");
const { avatarUpload } = require("../utils/upload");
const { formatName } = require("../utils/names");

const router = express.Router();

// multer records the browser's declared type, but a file migrated off disk
// has only its name to go on.
const MIME_BY_EXT = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const mimeForPath = (p) => MIME_BY_EXT[path.extname(String(p)).toLowerCase()] || "image/png";

const { publicUser } = require("../utils/publicUser");

router.get("/:userId/avatar", authenticate, async (req, res, next) => {
  try {
    const avatar = await getUserAvatar(req.params.userId);
    if (!avatar) return res.status(404).json({ error: "User not found" });

    // Bytes held in the database — the normal case, and the one that
    // survives a redeploy.
    if (avatar.data) {
      res.setHeader("Content-Type", avatar.mime || "image/png");
      res.setHeader("Cache-Control", "private, max-age=300");
      return res.end(avatar.data);
    }

    if (avatar.path && fs.existsSync(avatar.path)) {
      try {
        const bytes = fs.readFileSync(avatar.path);
        await updateUserAvatar(req.params.userId, bytes, mimeForPath(avatar.path));
        res.setHeader("Content-Type", mimeForPath(avatar.path));
        return res.end(bytes);
      } catch (err) {
        console.error("[avatar] could not migrate", avatar.path, err.message);
      }
    }
    return res.status(204).end();
  } catch (err) { next(err); }
});

router.post("/me/password", authenticate, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!bcrypt.compareSync(currentPassword || "", req.user.passwordHash)) {
      return res.status(400).json({ error: "Your current password isn't right" });
    }
    if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: "The new password must be at least 8 characters" });
    if (newPassword === currentPassword) return res.status(400).json({ error: "Choose a password different from the current one" });
    await updateUserPassword(req.user.id, bcrypt.hashSync(String(newPassword), 10));
    // Every other browser is signed out; this one carries on with a token
    // issued after the change.
    endSessions(await revokeUserSessions(req.user.id, "password", req.sessionId), "password");
    const user = await getUserById(req.user.id);
    res.json({ token: signAccessToken(user.id, req.sessionId), tokenExpiresAt: Date.now() + CONFIG.accessTtlMs, user: publicUser(user) });
  } catch (err) { next(err); }
});

router.patch("/me", authenticate, async (req, res, next) => {
  try {
    const { name } = req.body || {};
    const cleanName = formatName(name || "");
    if (!cleanName) return res.status(400).json({ error: "Name is required" });
    if (cleanName.length > 120) return res.status(400).json({ error: "Keep the name under 120 characters" });
    const user = await updateUserProfile(req.user.id, { name: cleanName });
    res.json({ user: publicUser(user) });
  } catch (err) { next(err); }
});

router.post("/me/avatar", authenticate, (req, res, next) => {
  avatarUpload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No image was uploaded" });
    const bytes = fs.readFileSync(req.file.path);
    const user = await updateUserAvatar(req.user.id, bytes, req.file.mimetype || mimeForPath(req.file.path));
    fs.unlink(req.file.path, () => {});
    res.json({ user: publicUser(user) });
  } catch (err) { next(err); }
});

const THEMES = ["system", "light", "warm", "dark"];
const ACCENT_PRESETS = ["damc", "blue", "indigo", "purple", "pink", "red", "orange", "yellow", "teal", "graphite"];
const isAccent = (v) => ACCENT_PRESETS.includes(v) || (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v));
const TINTS = ["off", "subtle", "rich"];

router.patch("/me/appearance", authenticate, async (req, res, next) => {
  try {
    const { theme, accent, tint } = req.body || {};
    if (theme !== undefined && theme !== null && !THEMES.includes(theme)) {
      return res.status(400).json({ error: `Theme must be one of: ${THEMES.join(", ")}` });
    }
    if (accent !== undefined && accent !== null && !isAccent(accent)) {
      return res.status(400).json({ error: "Accent must be a preset colour or a #rrggbb value" });
    }
    if (tint !== undefined && tint !== null && !TINTS.includes(tint)) {
      return res.status(400).json({ error: `Tint must be one of: ${TINTS.join(", ")}` });
    }
    const user = await updateUserAppearance(req.user.id, {
      theme,
      accent: typeof accent === "string" && accent.startsWith("#") ? accent.toLowerCase() : accent,
      tint,
    });
    const body = publicUser(user);

    try {
      getIO().to(`user:${req.user.id}`).emit("appearance:changed", {
        appearance: body.appearance,
        origin: typeof req.get("X-Client-Id") === "string" ? req.get("X-Client-Id").slice(0, 64) : null,
      });
    } catch {
      /* socket layer not up (tests) — the saved value is what matters */
    }
    res.json({ user: body });
  } catch (err) { next(err); }
});

module.exports = router;