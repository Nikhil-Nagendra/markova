import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

type HighlightCtor = new (...r: Range[]) => object;
type HighlightRegistry = { set: (k: string, v: object) => void; delete: (k: string) => void };

function registry(): { reg: HighlightRegistry; H: HighlightCtor } | null {
  const css = CSS as unknown as { highlights?: HighlightRegistry };
  const H = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  return css.highlights && H ? { reg: css.highlights, H } : null;
}

function findRanges(root: HTMLElement, q: string): Range[] {
  const out: Range[] = [];
  if (!q) return out;
  const needle = q.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => ((n.parentElement?.closest(".katex-mathml, .codeblock-head, svg") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)),
  });
  let node: Node | null;
  while ((node = walker.nextNode()) && out.length < 2000) {
    const text = (node.nodeValue ?? "").toLowerCase();
    let i = text.indexOf(needle);
    while (i >= 0) {
      const r = document.createRange();
      r.setStart(node, i);
      r.setEnd(node, i + needle.length);
      out.push(r);
      i = text.indexOf(needle, i + needle.length);
    }
  }
  return out;
}

/** In-document search using the CSS Highlight API, so the page DOM is never rewritten. */
export function FindBar({ root, scroller, onClose }: { root: HTMLElement | null; scroller: HTMLElement | null; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [cur, setCur] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  useEffect(() => {
    if (!root) return;
    const t = setTimeout(() => {
      const r = findRanges(root, q);
      setRanges(r);
      setCur(0);
    }, 80);
    return () => clearTimeout(t);
  }, [q, root]);

  useEffect(() => {
    const hl = registry();
    if (hl) {
      hl.reg.set("find", new hl.H(...ranges));
      hl.reg.set("find-current", ranges[cur] ? new hl.H(ranges[cur]) : new hl.H());
    }
    const r = ranges[cur];
    if (r && scroller) {
      const rect = r.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      if (rect.top < sr.top + 80 || rect.bottom > sr.bottom - 80) {
        scroller.scrollBy({ top: rect.top - sr.top - sr.height / 3, behavior: "smooth" });
      }
      if (!hl) {
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r);
      }
    }
  }, [ranges, cur, scroller]);

  useEffect(
    () => () => {
      const hl = registry();
      hl?.reg.delete("find");
      hl?.reg.delete("find-current");
    },
    [],
  );

  const step = (d: number) => ranges.length && setCur((c) => (c + d + ranges.length) % ranges.length);

  return (
    <div className="findbar" role="search">
      <input
        ref={input}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Find in document"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <span className="find-count">{q ? (ranges.length ? `${cur + 1} of ${ranges.length}` : "No matches") : ""}</span>
      <button type="button" className="icon-btn" aria-label="Previous match" onClick={() => step(-1)}>
        <ChevronUp size={16} strokeWidth={1.5} />
      </button>
      <button type="button" className="icon-btn" aria-label="Next match" onClick={() => step(1)}>
        <ChevronDown size={16} strokeWidth={1.5} />
      </button>
      <button type="button" className="icon-btn" aria-label="Close find" onClick={onClose}>
        <X size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}
