// Amounts in Ngultrum (en-IN grouping).

/* ------------------------------------------------------------------ */
/* Workspace shell                                                       */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Money (Payments + Executive dashboard)                               */
/* ------------------------------------------------------------------ */
// en-IN grouping (12,34,567) is how amounts are read in Bhutan.
export const fmtMoney = (n, currency = "BTN") => `${currency === "BTN" ? "Nu." : currency} ${Math.round(n || 0).toLocaleString("en-IN")}`;

export const fmtCompact = (n) => (n >= 1e7 ? `${(n / 1e7).toFixed(1)} Cr` : n >= 1e5 ? `${(n / 1e5).toFixed(1)} L` : Math.round(n).toLocaleString("en-IN"));

export const sum = (list) => list.reduce((a, b) => a + (b || 0), 0);
