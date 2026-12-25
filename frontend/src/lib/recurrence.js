// Repeating tasks: presets and plain-English descriptions.
import { shortDate } from "./dates.js";

/* ------------------------------------------------------------------ */
/* Recurring activities — the "does this repeat?" control               */
/* ------------------------------------------------------------------ */
export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const WEEKDAYS_ONLY = [1, 2, 3, 4, 5];

export const REPEAT_PRESETS = [
  { id: "none", label: "Does not repeat" },
  { id: "daily", label: "Daily" },
  { id: "weekdays", label: "Every weekday (Mon–Fri)" },
  { id: "weekly", label: "Weekly on…" },
  { id: "monthly", label: "Monthly on this date" },
];

const sameDays = (a = [], b = []) => a.length === b.length && a.every((d, i) => d === b[i]);

// Which preset a stored rule corresponds to — so reopening a task shows the
// control in the state the user left it, not reset to "Does not repeat".
export const presetOf = (rule) => {
  if (!rule) return "none";
  if (rule.freq === "daily") return "daily";
  if (rule.freq === "monthly") return "monthly";
  if (rule.freq === "weekly" && rule.interval === 1 && sameDays(rule.byWeekday, WEEKDAYS_ONLY)) return "weekdays";
  return "weekly";
};

export const describeRecurrence = (rule) => {
  if (!rule) return "";
  const every = rule.interval > 1 ? `every ${rule.interval} ` : "every ";
  let base;
  if (rule.freq === "daily") base = rule.interval > 1 ? `Repeats every ${rule.interval} days` : "Repeats daily";
  else if (rule.freq === "monthly") base = rule.interval > 1 ? `Repeats ${every}months on this date` : "Repeats monthly on this date";
  else if (sameDays(rule.byWeekday, WEEKDAYS_ONLY) && rule.interval === 1) base = "Repeats every weekday";
  else base = `Repeats ${every}week${rule.interval > 1 ? "s" : ""} on ${(rule.byWeekday || []).map((d) => WEEKDAY_LABELS[d]).join(", ")}`;
  return rule.until ? `${base}, until ${shortDate(rule.until)}` : base;
};
