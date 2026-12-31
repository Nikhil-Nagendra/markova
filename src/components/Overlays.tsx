import { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { modKey, isMac } from "../lib/ipc";

export type Toast = { id: number; text: string; action?: { label: string; run: () => void } };

export function Toasts({ items }: { items: Toast[] }) {
  return (
    <div className="toasts" aria-live="polite">
      <AnimatePresence>
        {items.map((t) => (
          <motion.div key={t.id} className="toast" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
            <span>{t.text}</span>
            {t.action && (
              <button type="button" className="toast-action" onClick={t.action.run}>
                {t.action.label}
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export type ConfirmSpec = {
  title: string;
  body?: string;
  actions: { label: string; kind?: "primary" | "danger"; run: () => void }[];
};

export function Confirm({ spec, onClose }: { spec: ConfirmSpec; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay dim" onPointerDown={onClose}>
      <motion.div
        className="dialog"
        role="alertdialog"
        aria-label={spec.title}
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <h2>{spec.title}</h2>
        {spec.body && <p>{spec.body}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {spec.actions.map((a, i) => (
            <button
              type="button"
              key={a.label}
              autoFocus={i === spec.actions.length - 1}
              className={`btn ${a.kind === "primary" ? "btn-primary" : a.kind === "danger" ? "btn-danger" : ""}`}
              onClick={() => {
                onClose();
                a.run();
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      </motion.div>
    </div>
  );
}

export function Lightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <motion.div className="lightbox" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      <motion.img src={src} alt={alt} initial={{ scale: 0.97 }} animate={{ scale: 1 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} />
      {alt && <div className="lightbox-cap">{alt}</div>}
    </motion.div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Command palette", `${modKey} K`],
  ["Open file", `${modKey} O`],
  ["Open folder", `${modKey} ⇧ O`],
  ["New document", `${modKey} N`],
  ["Save", `${modKey} S`],
  ["Edit or read", `${modKey} E`],
  ["Find in document", `${modKey} F`],
  ["Outline", `${modKey} \\`],
  ["Focus mode", `${modKey} ⇧ F`],
  ["Present", `${modKey} ⇧ P`],
  ["Export PDF", `${modKey} P`],
  ["Copy as rich text", `${modKey} ⇧ C`],
  ["Larger / smaller text", `${modKey} + / −`],
  ["Next theme", `${modKey} ⇧ T`],
  ["Close tab", `${modKey} W`],
  ["Next tab", `Ctrl Tab`],
  ["Library", `${modKey} ⇧ L`],
];

export function Shortcuts({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay dim" onPointerDown={onClose}>
      <motion.div className="dialog shortcuts" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <h2>Keyboard shortcuts</h2>
        <dl>
          {SHORTCUTS.map(([a, b]) => (
            <div key={a}>
              <dt>{a}</dt>
              <dd>
                {b.split(" ").map((k, i) => (
                  <kbd key={i}>{k}</kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <p className="muted small">{isMac ? "In presentation mode use the arrow keys, Esc to leave." : "In presentation mode use the arrow keys, Esc to leave."}</p>
      </motion.div>
    </div>
  );
}
