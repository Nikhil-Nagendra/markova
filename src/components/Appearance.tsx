import { motion } from "motion/react";
import { Minus, Plus } from "lucide-react";
import { THEMES, defaults, useSettings, type Face } from "../lib/settings";

const FACES: { id: Face; label: string; sample: string }[] = [
  { id: "serif", label: "Book", sample: "var(--font-serif)" },
  { id: "sans", label: "Sans", sample: "var(--font-ui)" },
  { id: "mono", label: "Mono", sample: "var(--font-mono)" },
];

const swatch: Record<string, [string, string]> = {
  auto: ["#fdfbf7", "#19191b"],
  paper: ["#fdfbf7", "#1f1b16"],
  sepia: ["#f6eddc", "#3a2c1e"],
  night: ["#19191b", "#e8e6e1"],
  ink: ["#11141c", "#e6e8ee"],
};

function Stepper({ label, value, onDec, onInc, display }: { label: string; value: number; onDec: () => void; onInc: () => void; display: string }) {
  return (
    <div className="ap-row">
      <span className="ap-label">{label}</span>
      <div className="stepper">
        <button type="button" className="icon-btn" onClick={onDec} aria-label={`Decrease ${label}`}>
          <Minus size={14} strokeWidth={1.5} />
        </button>
        <span className="stepper-val" aria-live="polite" data-value={value}>
          {display}
        </span>
        <button type="button" className="icon-btn" onClick={onInc} aria-label={`Increase ${label}`}>
          <Plus size={14} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}

export function Appearance({ onClose, anchor }: { onClose: () => void; anchor: { right: number; top: number } }) {
  const [s, set] = useSettings();
  return (
    <div className="overlay clear" onPointerDown={onClose}>
      <motion.div
        className="popover appearance"
        style={{ right: anchor.right, top: anchor.top }}
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        onPointerDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Appearance"
      >
        <div className="ap-section">
          <div className="ap-title">Theme</div>
          <div className="themes">
            {THEMES.map((t) => (
              <button type="button" key={t.id} className={`theme-chip ${s.theme === t.id ? "is-on" : ""}`} onClick={() => set({ theme: t.id })} aria-pressed={s.theme === t.id}>
                <span
                  className="theme-sw"
                  style={{
                    background: t.id === "auto" ? `linear-gradient(135deg, ${swatch.auto[0]} 50%, ${swatch.auto[1]} 50%)` : swatch[t.id][0],
                    color: swatch[t.id][1],
                  }}
                >
                  {t.id === "auto" ? "" : "Aa"}
                </span>
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="ap-section">
          <div className="ap-title">Typeface</div>
          <div className="seg wide">
            {FACES.map((f) => (
              <button type="button" key={f.id} className={s.face === f.id ? "is-on" : ""} onClick={() => set({ face: f.id })} style={{ fontFamily: f.sample }}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="ap-section">
          <Stepper label="Text size" value={s.size} display={`${s.size}px`} onDec={() => set({ size: s.size - 1 })} onInc={() => set({ size: s.size + 1 })} />
          <Stepper label="Line width" value={s.width} display={`${s.width}ch`} onDec={() => set({ width: s.width - 4 })} onInc={() => set({ width: s.width + 4 })} />
          <Stepper label="Line spacing" value={s.leading} display={s.leading.toFixed(2)} onDec={() => set({ leading: +(s.leading - 0.05).toFixed(2) })} onInc={() => set({ leading: +(s.leading + 0.05).toFixed(2) })} />
        </div>
        <div className="ap-section">
          <label className="ap-row toggle-row">
            <span className="ap-label">Justify text</span>
            <input type="checkbox" className="switch" checked={s.justify} onChange={(e) => set({ justify: e.target.checked })} />
          </label>
          <label className="ap-row toggle-row">
            <span className="ap-label">Hyphenation</span>
            <input type="checkbox" className="switch" checked={s.hyphenate} onChange={(e) => set({ hyphenate: e.target.checked })} />
          </label>
          <label className="ap-row toggle-row">
            <span className="ap-label">Sounds</span>
            <input
              type="checkbox"
              className="switch"
              checked={s.sounds}
              onChange={(e) => {
                set({ sounds: e.target.checked });
                if (e.target.checked) import("../lib/sound").then((m) => m.playRestore());
              }}
            />
          </label>
        </div>
        <button
          type="button"
          className="text-link quiet ap-reset"
          onClick={() => set({ face: defaults.face, size: defaults.size, width: defaults.width, leading: defaults.leading, justify: false, hyphenate: false })}
        >
          Reset text settings
        </button>
      </motion.div>
    </div>
  );
}
