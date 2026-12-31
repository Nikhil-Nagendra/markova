import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Root } from "hast";
import { X } from "lucide-react";
import { splitSlides } from "../lib/markdown";
import { inTauri } from "../lib/ipc";
import { Rendered } from "./Rendered";

/** Presentation mode: each top-level `---` starts a new slide. */
export function Present({ hast, docPath, onClose }: { hast: Root; docPath: string | null; onClose: () => void }) {
  const slides = useMemo(() => splitSlides(hast), [hast]);
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);

  useEffect(() => {
    if (!inTauri) return;
    const w = getCurrentWindow();
    w.setFullscreen(true).catch(() => {});
    return () => void w.setFullscreen(false).catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) {
        e.preventDefault();
        setDir(1);
        setI((x) => Math.min(slides.length - 1, x + 1));
      } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) {
        e.preventDefault();
        setDir(-1);
        setI((x) => Math.max(0, x - 1));
      } else if (e.key === "Home") setI(0);
      else if (e.key === "End") setI(slides.length - 1);
      else if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [slides.length, onClose]);

  if (!slides.length) return null;
  return (
    <div
      className="present"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a, button, input")) return;
        setDir(1);
        setI((x) => Math.min(slides.length - 1, x + 1));
      }}
    >
      <AnimatePresence mode="wait" custom={dir}>
        <motion.div
          key={i}
          className="slide prose face-sans"
          initial={{ opacity: 0, x: 24 * dir }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24 * dir }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
        >
          <Rendered hast={slides[i]} docPath={docPath} />
        </motion.div>
      </AnimatePresence>
      <div className="present-bar">
        <span className="mono">
          {i + 1} / {slides.length}
        </span>
        <span className="present-progress">
          <span style={{ width: `${((i + 1) / slides.length) * 100}%` }} />
        </span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Exit presentation">
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}
