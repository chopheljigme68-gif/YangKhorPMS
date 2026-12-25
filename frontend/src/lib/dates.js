// Dates: local ISO strings and dd/mm/yyyy display.

export const localDateStr = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

// Day arithmetic on a 'YYYY-MM-DD' string. Built at local noon so a DST
// change can never land the result on the wrong calendar day.
export const shiftDateStr = (dateStr, days) => {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDateStr(d);
};

/* ------------------------------------------------------------------ */
/* Dates — always dd/mm/yyyy                                            */
/* ------------------------------------------------------------------ */
export const isoToDisplay = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

// Mirrors the server's rule in tasks.routes.js PATCH, so the dialog can show
// the label the moment the new date is picked rather than only after saving.
export const wouldBecomeReminder = (draft) =>
  Boolean(draft.id && draft.originalDue && draft.due && !draft.originalRecurring) &&
  draft.due > draft.originalDue && draft.originalDue < localDateStr() &&
  draft.originalStatus !== "done" && draft.status !== "done";

export const displayToIso = (text) => {
  const m = (text || "").trim().match(/^(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2}|\d{4})$/);
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  let year = parseInt(m[3], 10);
  if (m[3].length === 2) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  // Reject 31/02 and friends: the Date round-trip catches any day that
  // doesn't exist in that month.
  const probe = new Date(`${iso}T12:00:00`);
  if (probe.getUTCDate && probe.getDate() !== day) return null;
  return iso;
};

export const dueMeta = (dateStr, status) => {
  if (status === "done") return { label: "Completed", tone: "var(--stage-done)" };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const due = new Date(dateStr + "T00:00:00");
  const diff = Math.round((due - today) / 86400000);
  if (diff < 0) return { label: `${Math.abs(diff)}d overdue`, tone: "var(--pri-high)" };
  if (diff === 0) return { label: "Due today", tone: "var(--pri-medium)" };
  if (diff === 1) return { label: "Due tomorrow", tone: "var(--pri-medium)" };
  return { label: `Due in ${diff}d`, tone: "var(--text-dim)" };
};

export const timeAgo = (iso) => {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
};

export const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// "Sept", not "Sep" — four letters for September is what this office writes,
// and it is the one month where the three-letter form looks wrong to them.
export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

export const dateParts = (dateStr) => {
  const [y, m, d] = String(dateStr || "").slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return { y, m, d, weekday: new Date(y, m - 1, d, 12).getDay() };
};

export const shortDate = (dateStr) => {
  const p = dateParts(dateStr);
  return p ? `${p.d} ${MONTH_NAMES[p.m - 1]}` : "";
};

export const dayAndDate = (dateStr) => {
  const p = dateParts(dateStr);
  return p ? `${WEEKDAY_NAMES[p.weekday]} ${p.d} ${MONTH_NAMES[p.m - 1]}` : "";
};
