// Small formatting helpers: people, times.

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */
export const memberById = (users, id) => users.find((u) => u.id === id);

export const formatTimeLabel = (hhmm) => {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${period}`;
};

export const formatTimeRange = (start, end) => {
  if (!start) return "";
  return end ? `${formatTimeLabel(start)} – ${formatTimeLabel(end)}` : formatTimeLabel(start);
};
