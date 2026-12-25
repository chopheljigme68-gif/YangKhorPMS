/** @type {import('tailwindcss').Config} */
// Tailwind is used for the newer, Plane-style components (dashboard
// statistics, list layout). Preflight is OFF on purpose: the rest of the app
// is styled by styles.css, and Tailwind's reset would restyle every existing
// button, heading and input at once. Colours map to the same CSS variables
// the themes define, so Tailwind classes follow light/dark/warm and the
// person's accent automatically.
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        canvas: "var(--ink)",
        panel: "var(--panel)",
        raised: "var(--raised)",
        line: "var(--line)",
        ink: "var(--text)",
        dim: "var(--text-dim)",
        faint: "var(--text-faint)",
        accent: "var(--accent)",
        "accent-soft": "var(--accent-soft)",
        success: "var(--success)",
        danger: "var(--pri-high)",
        warn: "var(--pri-medium)",
      },
      fontFamily: { sans: ["'Inter Variable'", "Inter", "system-ui", "sans-serif"] },
      borderRadius: { DEFAULT: "6px", md: "6px", lg: "8px" },
    },
  },
  plugins: [],
};
