// Appearance menu.
import { useEffect, useRef, useState } from "react";
import { Monitor, Moon, Sun, Sunset } from "lucide-react";
import { accentLabel, ACCENTS, themeSurfaces, TINT_LEVELS } from "../../appearance.js";
import { useTheme } from "../../context/ThemeContext.jsx";

const THEME_OPTIONS = [
  { id: "system", label: "Auto", icon: Monitor, hint: "Follows your device" },
  { id: "light", label: "Light", icon: Sun, hint: "Cool and bright" },
  { id: "warm", label: "Warm", icon: Sunset, hint: "Easier on the eyes" },
  { id: "dark", label: "Dark", icon: Moon, hint: "Low light" },
];

const ThemePreviewWindow = ({ themeId, accent, tint }) => {
  const p = themeSurfaces(accent, themeId, tint);
  const acc = p.accent;
  return (
    <svg viewBox="0 0 60 40" width="100%" height="100%" aria-hidden="true" style={{ display: "block" }}>
      <rect width="60" height="40" fill={p.page} />
      <rect x="0" y="0" width="16" height="40" fill={p.panel} />
      <rect x="3" y="6" width="10" height="3" rx="1.5" fill={acc} opacity="0.9" />
      <rect x="3" y="12" width="8" height="2" rx="1" fill={p.text} opacity="0.6" />
      <rect x="3" y="16" width="9" height="2" rx="1" fill={p.text} opacity="0.6" />
      <rect x="20" y="6" width="36" height="28" rx="3" fill={p.panel} stroke={p.line} strokeWidth="0.75" />
      <rect x="24" y="11" width="20" height="2.5" rx="1.25" fill={p.text} opacity="0.7" />
      <rect x="24" y="17" width="26" height="2" rx="1" fill={p.text} opacity="0.45" />
      <rect x="40" y="26" width="12" height="5" rx="2.5" fill={acc} />
    </svg>
  );
};

export const ThemeMenu = () => {
  const { theme, preference, accent, tint, tintInEffect, systemTheme, setPreference, setAccent, setTint, resetAppearance } = useTheme();
  const [open, setOpen] = useState(false);
  const [hoverAccent, setHoverAccent] = useState(null);
  const ref = useRef(null);
  const customRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onClick); document.removeEventListener("keydown", onKey); };
  }, [open]);

  // The button shows what is actually PAINTED, so the icon always matches
  // what you are looking at — including when Auto flips at sunset.
  const painted = THEME_OPTIONS.find((o) => o.id === theme) || THEME_OPTIONS[3];
  const PaintedIcon = painted.icon;
  const isCustom = typeof accent === "string" && accent.startsWith("#");
  const isDefault = preference === "light" && accent === "damc" && tintInEffect === "off";

  const swatchColor = (a) =>
    a.id === "damc" ? a.swatch : theme === "dark" ? a.dark : a.light;

  // Arrow keys move through a radio group, as they do in any native one.
  const onRadioKeys = (e, items, currentIndex, pick) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (currentIndex + step + items.length) % items.length;
    pick(items[next]);
    const group = e.currentTarget.closest("[role=radiogroup]");
    group?.querySelectorAll("[role=radio]")[next]?.focus();
  };

  useEffect(() => { setHoverAccent(null); }, [accent]);

  const accentIndex = ACCENTS.findIndex((a) => a.id === accent);
  const nameFor = (value) =>
    typeof value === "string" && value.startsWith("#") ? `Custom · ${value.toUpperCase()}` : accentLabel(value);
  const shownName = hoverAccent ? nameFor(hoverAccent) : nameFor(accent);

  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button
        className="tfh-btn tfh-btn-ghost" style={{ padding: 8 }}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog" aria-expanded={open}
        aria-label="Appearance"
        title="Appearance — theme and accent colour"
      >
        <PaintedIcon size={16} />
      </button>

      {open && (
        <div className="tfh-card tfh-fade-in tfh-appearance" role="dialog" aria-label="Appearance">
          <div className="tfh-appearance-heading">Appearance</div>
          <div className="tfh-appearance-themes" role="radiogroup" aria-label="Theme">
            {THEME_OPTIONS.map((o, i) => {
              const active = preference === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  className={`tfh-theme-tile ${active ? "active" : ""}`}
                  onClick={() => setPreference(o.id)}
                  onKeyDown={(e) => onRadioKeys(e, THEME_OPTIONS, i, (x) => setPreference(x.id))}
                  title={o.hint}
                >
                  <span className="tfh-theme-tile-preview">
                    {o.id === "system" ? (
                      // Auto is drawn as light and dark halves, the way macOS
                      // draws it — it IS both, depending on the hour.
                      <span style={{ display: "flex", width: "100%", height: "100%" }}>
                        <span style={{ width: "50%", overflow: "hidden" }}>
                          <span style={{ display: "block", width: "200%", height: "100%" }}><ThemePreviewWindow themeId="light" accent={accent} tint={tint} /></span>
                        </span>
                        <span style={{ width: "50%", overflow: "hidden", direction: "rtl" }}>
                          <span style={{ display: "block", width: "200%", height: "100%" }}><ThemePreviewWindow themeId="dark" accent={accent} tint={tint} /></span>
                        </span>
                      </span>
                    ) : (
                      <ThemePreviewWindow themeId={o.id} accent={accent} tint={tint} />
                    )}
                  </span>
                  <span className="tfh-theme-tile-label">{o.label}</span>
                </button>
              );
            })}
          </div>
          <div className="tfh-appearance-hint">
            {preference === "system"
              ? `Following your device · ${systemTheme === "dark" ? "dark" : "light"} right now`
              : THEME_OPTIONS.find((o) => o.id === preference)?.hint}
          </div>

          <div className="tfh-appearance-heading" style={{ marginTop: 14 }}>Accent colour</div>
          <div
            className="tfh-accent-row" role="radiogroup" aria-label="Accent colour"
            onMouseLeave={() => setHoverAccent(null)}
          >
            {ACCENTS.map((a, i) => {
              const active = accent === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={a.label}
                  tabIndex={active || (accentIndex === -1 && i === 0) ? 0 : -1}
                  className={`tfh-accent-swatch ${active ? "active" : ""}`}
                  style={{ "--swatch": swatchColor(a) }}
                  onClick={() => setAccent(a.id)}
                  onMouseEnter={() => setHoverAccent(a.id)}
                  onFocus={() => setHoverAccent(a.id)}
                  onBlur={() => setHoverAccent(null)}
                  onKeyDown={(e) => onRadioKeys(e, ACCENTS, i, (x) => setAccent(x.id))}
                  title={a.label}
                />
              );
            })}
            <label
              className={`tfh-accent-swatch custom ${isCustom ? "active" : ""}`}
              style={isCustom ? { "--swatch": accent } : undefined}
              title="Custom colour"
              onMouseEnter={() => setHoverAccent(isCustom ? accent : "#custom")}
            >
              <input
                ref={customRef}
                type="color"
                aria-label="Custom accent colour"
                value={isCustom ? accent : "#3a7bd5"}
                onInput={(e) => setAccent(e.target.value)}
                onChange={(e) => setAccent(e.target.value)}
              />
            </label>
          </div>
          <div className="tfh-appearance-accent-name">
            {hoverAccent === "#custom" ? "Custom…" : shownName}
          </div>

          <div className="tfh-appearance-heading" style={{ marginTop: 14 }}>Background tint</div>
          <div className="tfh-segmented" role="radiogroup" aria-label="Background tint">
            {TINT_LEVELS.map((level, i) => {
              const active = tintInEffect === level;
              return (
                <button
                  key={level}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  className={`tfh-segment ${active ? "active" : ""}`}
                  onClick={() => setTint(level)}
                  onKeyDown={(e) => onRadioKeys(e, TINT_LEVELS, i, (x) => setTint(x))}
                >
                  {level === "off" ? "Off" : level === "subtle" ? "Subtle" : "Rich"}
                </button>
              );
            })}
          </div>
          <div className="tfh-appearance-hint">
            {tintInEffect === "off"
              ? "Only buttons and highlights take the colour."
              : tintInEffect === "subtle"
                ? "The page and cards take a hint of the colour."
                : "The whole interface is washed in the colour."}
          </div>

          <div className="tfh-appearance-footer">
            <span>Only you see this. It follows you to any computer you sign in on, and stays after you sign out.</span>
            {!isDefault && (
              <button type="button" className="tfh-appearance-reset" onClick={resetAppearance}>
                Reset
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
