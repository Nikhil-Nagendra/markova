import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { Search, CornerDownLeft, Hash, FileText, Command as CmdIcon, TextSearch } from "lucide-react";

export type PaletteItem = {
  id: string;
  label: string;
  hint?: string;
  group: "Commands" | "Sections" | "Recent" | "In your files";
  keys?: string;
  run: () => void;
};

/** Fuzzy score: every query character must appear in order. Earlier and adjacent hits score higher. */
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 1;
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct;
  let score = 0;
  let ti = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    streak = found === ti ? streak + 1 : 0;
    score += 10 + streak * 5 - (found - ti);
    ti = found + 1;
  }
  return score;
}

const icons = { Commands: CmdIcon, Sections: Hash, Recent: FileText, "In your files": TextSearch };

export function Palette({
  items,
  onClose,
  initial = "",
  searchFiles,
}: {
  items: PaletteItem[];
  onClose: () => void;
  initial?: string;
  searchFiles?: (q: string) => Promise<PaletteItem[]>;
}) {
  const [q, setQ] = useState(initial);
  const [fileHits, setFileHits] = useState<PaletteItem[]>([]);

  // Text inside files is searched once the query is long enough to be useful.
  useEffect(() => {
    setFileHits([]);
    if (!searchFiles || q.trim().length < 3) return;
    let live = true;
    const t = setTimeout(() => searchFiles(q.trim()).then((h) => live && setFileHits(h)).catch(() => {}), 220);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, searchFiles]);
  const [i, setI] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const scored = items
      .map((it) => ({ it, s: fuzzy(q, it.label + " " + (it.hint ?? "")) }))
      .filter((x) => x.s >= 0);
    if (q) scored.sort((a, b) => b.s - a.s);
    return [...scored.slice(0, 40).map((x) => x.it), ...fileHits.slice(0, 30)];
  }, [items, q, fileHits]);

  useEffect(() => setI(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
  }, [i]);

  const pick = (it?: PaletteItem) => {
    if (!it) return;
    onClose();
    // Let the palette close before running, so focus lands in the right place.
    requestAnimationFrame(() => it.run());
  };

  let lastGroup = "";
  return (
    <div className="overlay" onPointerDown={onClose}>
      <motion.div
        className="palette"
        role="dialog"
        aria-label="Command palette"
        initial={{ opacity: 0, y: -8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <label className="palette-input">
          <Search size={18} strokeWidth={1.5} aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search commands, sections, and text in your files"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setI((x) => Math.min(results.length - 1, x + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setI((x) => Math.max(0, x - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                pick(results[i]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
        </label>
        <div className="palette-list" ref={listRef} role="listbox">
          {results.length === 0 && <div className="palette-empty">No results</div>}
          {results.map((it, idx) => {
            const Icon = icons[it.group];
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <div key={it.id}>
                {head && <div className="palette-group">{head}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === i}
                  data-i={idx}
                  className={`palette-item ${idx === i ? "is-on" : ""}`}
                  onPointerMove={() => setI(idx)}
                  onClick={() => pick(it)}
                >
                  <Icon size={16} strokeWidth={1.5} aria-hidden />
                  <span className="palette-label">{it.label}</span>
                  {it.hint && <span className="palette-hint">{it.hint}</span>}
                  {it.keys && <kbd>{it.keys}</kbd>}
                  {idx === i && <CornerDownLeft size={14} strokeWidth={1.5} className="palette-enter" aria-hidden />}
                </button>
              </div>
            );
          })}
        </div>
      </motion.div>
    </div>
  );
}
