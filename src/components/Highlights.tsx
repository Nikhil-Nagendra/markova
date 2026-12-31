import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Highlighter, MessageSquarePlus, Trash2 } from "lucide-react";
import { api, inTauri, type Annotation } from "../lib/ipc";
import { annotationFromSelection, findAnnotation, paint, rangeAtPoint, textMap } from "../lib/anchors";
import { timeAgo } from "../lib/format";

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export type HighlightsApi = {
  items: Annotation[];
  missing: Set<string>;
  goTo: (id: string) => void;
  remove: (id: string) => void;
};

/**
 * Highlights for one document. Stored by Rust in the app-data folder, never in the file.
 * Returns the list for the sidebar plus the floating UI (selection bar and note popover).
 */
export function useHighlights({
  docPath,
  prose,
  scroller,
  version,
  toast,
}: {
  docPath: string | null;
  prose: HTMLElement | null;
  scroller: HTMLElement | null;
  version: unknown;
  toast?: (msg: string) => void;
}) {
  const [items, setItems] = useState<Annotation[]>([]);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [bar, setBar] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState<{ id: string; x: number; y: number; focus: boolean } | null>(null);
  const ranges = useRef(new Map<string, Range>());
  const enabled = !!docPath && inTauri;

  useEffect(() => {
    setItems([]);
    if (!enabled) return;
    let live = true;
    api
      .getAnnotations(docPath!)
      .then((a) => live && setItems(Array.isArray(a) ? a : []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [docPath, enabled]);

  const save = useCallback(
    (next: Annotation[]) => {
      setItems(next);
      if (docPath) api.setAnnotations(docPath, next).catch(() => toast?.("Could not save highlights"));
    },
    [docPath, toast],
  );

  // Paint highlights after every render of the document.
  useEffect(() => {
    if (!prose) return;
    const raf = requestAnimationFrame(() => {
      const map = textMap(prose);
      const found = new Map<string, Range>();
      const lost = new Set<string>();
      for (const a of items) {
        const r = findAnnotation(map, a);
        if (r) found.set(a.id, r);
        else lost.add(a.id);
      }
      ranges.current = found;
      setMissing(lost);
      paint("hl", items.filter((a) => !a.note && found.has(a.id)).map((a) => found.get(a.id)!));
      paint("hl-note", items.filter((a) => a.note && found.has(a.id)).map((a) => found.get(a.id)!));
    });
    return () => cancelAnimationFrame(raf);
  }, [items, prose, version]);

  useEffect(
    () => () => {
      paint("hl", []);
      paint("hl-note", []);
    },
    [],
  );

  // Show the bar when text is selected inside the page.
  useEffect(() => {
    if (!enabled || !scroller) return;
    const onUp = () =>
      setTimeout(() => {
        const sel = window.getSelection();
        if (!prose || !sel || sel.isCollapsed || !sel.rangeCount || !prose.contains(sel.anchorNode)) return setBar(null);
        const rects = sel.getRangeAt(0).getClientRects();
        const last = rects[rects.length - 1];
        if (!last) return;
        setBar({ x: last.right, y: last.bottom });
      }, 0);
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".hl-bar, .hl-pop")) return;
      setBar(null);
      // Clicking a highlight opens its note.
      const id = rangeAtPoint(ranges.current, e.clientX, e.clientY);
      if (id && window.getSelection()?.isCollapsed !== false) {
        setOpen({ id, x: e.clientX, y: e.clientY, focus: false });
      } else setOpen(null);
    };
    const hide = () => setBar(null);
    scroller.addEventListener("pointerup", onUp);
    scroller.addEventListener("pointerdown", onDown);
    scroller.addEventListener("scroll", hide, { passive: true });
    document.addEventListener("keyup", onUp);
    return () => {
      scroller.removeEventListener("pointerup", onUp);
      scroller.removeEventListener("pointerdown", onDown);
      scroller.removeEventListener("scroll", hide);
      document.removeEventListener("keyup", onUp);
    };
  }, [enabled, scroller, prose]);

  const create = (withNote: boolean) => {
    if (!prose) return;
    const sel = window.getSelection();
    const a = annotationFromSelection(prose, sel);
    if (!a) return setBar(null);
    const item: Annotation = { ...a, id: newId(), note: "", createdAt: Date.now() };
    const rect = sel!.getRangeAt(0).getBoundingClientRect();
    sel!.removeAllRanges();
    setBar(null);
    save([...items, item]);
    if (withNote) setOpen({ id: item.id, x: rect.left + rect.width / 2, y: rect.bottom, focus: true });
    else if (!localStorage.getItem("markova.hint.highlight")) {
      localStorage.setItem("markova.hint.highlight", "1");
      toast?.("Highlighted. Click it to add a note. Every highlight is listed under Highlights in the sidebar");
    }
  };

  const goTo = (id: string) => {
    const r = ranges.current.get(id);
    if (!r || !scroller) return;
    const rect = r.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    scroller.scrollBy({ top: rect.top - sr.top - sr.height / 3, behavior: "smooth" });
    // Briefly mark it so the eye finds it.
    paint("hl-flash", [r]);
    setTimeout(() => paint("hl-flash", []), 1400);
  };

  const remove = (id: string) => {
    save(items.filter((a) => a.id !== id));
    setOpen(null);
  };

  const current = open ? items.find((a) => a.id === open.id) : null;

  const ui = (
    <>
      {bar && (
        <motion.div
          className="hl-bar"
          style={{ left: Math.min(bar.x, window.innerWidth - 220), top: Math.min(bar.y + 8, window.innerHeight - 60) }}
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.14 }}
          onPointerDown={(e) => e.preventDefault()}
        >
          <button type="button" onClick={() => create(false)}>
            <Highlighter size={14} strokeWidth={1.5} /> Highlight
          </button>
          <button type="button" onClick={() => create(true)}>
            <MessageSquarePlus size={14} strokeWidth={1.5} /> Note
          </button>
        </motion.div>
      )}
      {open && current && (
        <NotePopover
          key={current.id}
          item={current}
          x={open.x}
          y={open.y}
          autoFocus={open.focus}
          onChange={(note) => save(items.map((a) => (a.id === current.id ? { ...a, note } : a)))}
          onRemove={() => remove(current.id)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );

  return { items, missing, ui, goTo, remove, enabled };
}

function NotePopover({
  item,
  x,
  y,
  autoFocus,
  onChange,
  onRemove,
  onClose,
}: {
  item: Annotation;
  x: number;
  y: number;
  autoFocus: boolean;
  onChange: (note: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(item.note);
  const ref = useRef<HTMLTextAreaElement>(null);
  const commit = () => text !== item.note && onChange(text.trim());
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".hl-pop")) return;
      commit();
      onClose();
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  });
  return (
    <motion.div
      className="hl-pop"
      role="dialog"
      aria-label="Highlight"
      style={{ left: Math.max(12, Math.min(x - 150, window.innerWidth - 312)), top: Math.min(y + 10, window.innerHeight - 220) }}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
    >
      <div className="hl-quote">{item.quote.length > 140 ? item.quote.slice(0, 137) + "..." : item.quote}</div>
      <textarea
        ref={ref}
        value={text}
        placeholder="Add a note"
        rows={3}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
            e.preventDefault();
            commit();
            onClose();
          }
        }}
      />
      <div className="hl-pop-foot">
        <span className="muted small">{timeAgo(item.createdAt)}</span>
        <button type="button" className="text-link quiet" onClick={onRemove}>
          <Trash2 size={13} strokeWidth={1.5} /> Remove
        </button>
      </div>
    </motion.div>
  );
}

export function HighlightList({ api: h }: { api: HighlightsApi }) {
  if (!h.items.length)
    return <p className="hl-empty">Select text in the document to highlight it or add a note.</p>;
  return (
    <ol className="hl-list">
      {h.items.map((a) => (
        <li key={a.id}>
          <button type="button" className={`hl-item ${h.missing.has(a.id) ? "is-missing" : ""}`} onClick={() => h.goTo(a.id)} title={h.missing.has(a.id) ? "This text is no longer in the document" : undefined}>
            <span className="hl-item-quote">{a.quote}</span>
            {a.note && <span className="hl-item-note">{a.note}</span>}
            {h.missing.has(a.id) && <span className="hl-item-gone">Text no longer in document</span>}
          </button>
          <button type="button" className="icon-btn hl-item-x" aria-label="Remove highlight" title="Remove" onClick={() => h.remove(a.id)}>
            <Trash2 size={13} strokeWidth={1.5} />
          </button>
        </li>
      ))}
    </ol>
  );
}
