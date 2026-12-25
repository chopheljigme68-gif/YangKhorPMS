const express = require("express");
const {
  listMeetings, getMeeting, createMeeting, updateMeeting, deleteMeeting, getWorkspaceMembers, getProjectById,
} = require("../db");
const { authenticate } = require("../auth");
const { requireWorkspaceMember, denyRole } = require("../middleware/workspace");
const { notify, broadcastMeetingsChanged } = require("../utils/notify");

// Meetings are entered on the Activity Log and shown on the calendar.
// Everyone but the CEO/CTO keeps one; each member edits only their own
// (an admin may tidy anyone's). The whole team can see them all.
const router = express.Router({ mergeParams: true });
router.use(authenticate, requireWorkspaceMember, denyRole("executive"));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RANGE_DAYS = 400;

const isRealDate = (s) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// Checks a create/update body; returns { meeting } or { error }.
async function readMeeting(req) {
  const b = req.body || {};
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (!title) return { error: "Give the meeting a title" };
  if (title.length > 200) return { error: "Keep the title under 200 characters" };
  if (!isRealDate(b.date)) return { error: "Pick a valid date" };
  if (!TIME_RE.test(b.start || "")) return { error: "Start time must be HH:MM" };
  const end = b.end ? b.end : null;
  if (end !== null && !TIME_RE.test(end)) return { error: "End time must be HH:MM" };
  if (end !== null && end <= b.start) return { error: "The meeting must end after it starts" };
  const location = typeof b.location === "string" ? b.location.trim() : "";
  if (location.length > 200) return { error: "Keep the location under 200 characters" };
  const notes = typeof b.notes === "string" ? b.notes : "";
  if (notes.length > 4000) return { error: "Keep the notes under 4,000 characters" };

  let projectId = null;
  if (b.projectId) {
    const project = UUID_RE.test(b.projectId) ? await getProjectById(b.projectId) : null;
    if (!project || project.workspaceId !== req.params.workspaceId) return { error: "That project isn't in this workspace" };
    projectId = project.id;
  }

  const raw = b.attendeeIds === undefined ? [] : b.attendeeIds;
  if (!Array.isArray(raw) || raw.length > 50) return { error: "Attendees must be a list of up to 50 members" };
  const memberIds = new Set((await getWorkspaceMembers(req.params.workspaceId)).map((m) => m.id));
  const attendeeIds = [...new Set(raw)];
  if (attendeeIds.some((id) => typeof id !== "string" || !memberIds.has(id))) return { error: "Every attendee must be a member of this workspace" };

  return { meeting: { date: b.date, start: b.start, end, title, location, notes, projectId, attendeeIds } };
}

const canEdit = (req, meeting) => meeting.userId === req.user.id || req.membership.role === "admin";

async function tellNewAttendees(req, meeting, previous = []) {
  const before = new Set(previous);
  for (const userId of meeting.attendeeIds) {
    if (before.has(userId) || userId === req.user.id) continue;
    await notify({
      userId, type: "meeting", taskId: null, taskTitle: null, workspaceId: req.params.workspaceId,
      message: `${req.user.name || "A teammate"} added you to "${meeting.title}" on ${meeting.date} at ${meeting.start}`,
    });
  }
}

// ?from=YYYY-MM-DD&to=YYYY-MM-DD[&mine=1]
router.get("/", async (req, res, next) => {
  try {
    const { from, to, mine } = req.query;
    if (!isRealDate(from) || !isRealDate(to)) return res.status(400).json({ error: "Give a from and to date (YYYY-MM-DD)" });
    if (to < from) return res.status(400).json({ error: "'to' is before 'from'" });
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > MAX_RANGE_DAYS) return res.status(400).json({ error: `Ask for at most ${MAX_RANGE_DAYS} days at a time` });
    const meetings = await listMeetings(req.params.workspaceId, { from, to, userId: mine === "1" ? req.user.id : undefined });
    res.json({ meetings });
  } catch (err) { next(err); }
});

router.post("/", async (req, res, next) => {
  try {
    const { meeting, error } = await readMeeting(req);
    if (error) return res.status(400).json({ error });
    const saved = await createMeeting({ ...meeting, workspaceId: req.params.workspaceId, userId: req.user.id });
    await tellNewAttendees(req, saved);
    broadcastMeetingsChanged(req.params.workspaceId);
    res.status(201).json({ meeting: saved });
  } catch (err) { next(err); }
});

router.put("/:meetingId", async (req, res, next) => {
  try {
    const existing = UUID_RE.test(req.params.meetingId) ? await getMeeting(req.params.meetingId) : null;
    if (!existing || existing.workspaceId !== req.params.workspaceId) return res.status(404).json({ error: "Meeting not found" });
    if (!canEdit(req, existing)) return res.status(403).json({ error: "Only the person who added this meeting can change it" });
    const { meeting, error } = await readMeeting(req);
    if (error) return res.status(400).json({ error });
    const saved = await updateMeeting(existing.id, meeting);
    await tellNewAttendees(req, saved, existing.attendeeIds);
    broadcastMeetingsChanged(req.params.workspaceId);
    res.json({ meeting: saved });
  } catch (err) { next(err); }
});

router.delete("/:meetingId", async (req, res, next) => {
  try {
    const existing = UUID_RE.test(req.params.meetingId) ? await getMeeting(req.params.meetingId) : null;
    if (!existing || existing.workspaceId !== req.params.workspaceId) return res.status(404).json({ error: "Meeting not found" });
    if (!canEdit(req, existing)) return res.status(403).json({ error: "Only the person who added this meeting can delete it" });
    await deleteMeeting(existing.id);
    broadcastMeetingsChanged(req.params.workspaceId);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
