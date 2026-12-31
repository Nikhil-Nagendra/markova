/**
 * Text anchors for highlights. A highlight is stored as its quote plus a little
 * text before and after, so it can be found again after the document is edited.
 * Painting uses the CSS Highlight API, so the rendered page is never modified.
 */
import type { Annotation } from "./ipc";

const CONTEXT = 32;
const SKIP = ".katex-mathml, .codeblock-head, .props, svg, button, .img-blocked, .backlinks";

type Seg = { node: Text; start: number };
export type TextMap = { text: string; segs: Seg[] };

export function textMap(root: HTMLElement): TextMap {
  const segs: Seg[] = [];
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let n: Node | null;
  while ((n = walker.nextNode())) {
    segs.push({ node: n as Text, start: text.length });
    text += (n as Text).data;
  }
  return { text, segs };
}

function locate(map: TextMap, offset: number): { node: Text; offset: number } | null {
  let lo = 0;
  let hi = map.segs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = map.segs[mid];
    if (s.start > offset) hi = mid - 1;
    else if (s.start + s.node.data.length < offset) lo = mid + 1;
    else return { node: s.node, offset: offset - s.start };
  }
  return null;
}

function rangeFor(map: TextMap, start: number, end: number): Range | null {
  const a = locate(map, start);
  const b = locate(map, end);
  if (!a || !b) return null;
  const r = document.createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}

/** Offset of a DOM position inside the text map. */
function offsetOf(map: TextMap, node: Node, offset: number): number | null {
  if (node.nodeType !== Node.TEXT_NODE) {
    // Element position: use the first text node at or after it.
    const el = node as Element;
    const child = el.childNodes[offset] ?? null;
    const walker = document.createTreeWalker(child ?? el, NodeFilter.SHOW_TEXT);
    const t = child ? (child.nodeType === Node.TEXT_NODE ? child : walker.nextNode()) : null;
    if (!t) return null;
    node = t;
    offset = 0;
  }
  const seg = map.segs.find((s) => s.node === node);
  return seg ? seg.start + offset : null;
}

/** Turn the current selection into a new highlight, or null if it is not inside the page. */
export function annotationFromSelection(root: HTMLElement, sel: Selection | null): Omit<Annotation, "id" | "note" | "createdAt"> | null {
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.commonAncestorContainer)) return null;
  const map = textMap(root);
  const start = offsetOf(map, r.startContainer, r.startOffset);
  const end = offsetOf(map, r.endContainer, r.endOffset);
  if (start === null || end === null || end <= start) return null;
  // Snap to whole words, so a sloppy drag still highlights what was meant.
  const word = /[\p{L}\p{N}'’]/u;
  let s = start;
  let e = end;
  while (s > 0 && word.test(map.text[s - 1]) && word.test(map.text[s])) s--;
  while (e < map.text.length && word.test(map.text[e]) && word.test(map.text[e - 1])) e++;
  while (s < e && /\s/.test(map.text[s])) s++;
  while (e > s && /\s/.test(map.text[e - 1])) e--;
  return build(map, s, e);
}

function build(map: TextMap, start: number, end: number) {
  const quote = map.text.slice(start, end);
  if (!quote.trim() || quote.length > 5000) return null;
  return {
    quote,
    prefix: map.text.slice(Math.max(0, start - CONTEXT), start),
    suffix: map.text.slice(end, end + CONTEXT),
  };
}

function commonSuffix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
function commonPrefix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** Find where an annotation sits now. Picks the occurrence whose surroundings match best. */
export function findAnnotation(map: TextMap, a: Pick<Annotation, "quote" | "prefix" | "suffix">): Range | null {
  let best = -1;
  let bestScore = -1;
  let i = map.text.indexOf(a.quote);
  let guard = 0;
  while (i >= 0 && guard++ < 500) {
    const before = map.text.slice(Math.max(0, i - CONTEXT), i);
    const after = map.text.slice(i + a.quote.length, i + a.quote.length + CONTEXT);
    const score = commonSuffix(before, a.prefix) + commonPrefix(after, a.suffix);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
    i = map.text.indexOf(a.quote, i + 1);
  }
  if (best < 0) return null;
  return rangeFor(map, best, best + a.quote.length);
}

type HighlightCtor = new (...r: Range[]) => object;
type Registry = { set: (k: string, v: object) => void; delete: (k: string) => void };

export function paint(name: string, ranges: Range[]) {
  const reg = (CSS as unknown as { highlights?: Registry }).highlights;
  const H = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  if (!reg || !H) return;
  if (ranges.length) reg.set(name, new H(...ranges));
  else reg.delete(name);
}

/** Which range, if any, sits under a screen point. */
export function rangeAtPoint(ranges: Map<string, Range>, x: number, y: number): string | null {
  for (const [id, r] of ranges) {
    for (const rect of Array.from(r.getClientRects())) {
      if (x >= rect.left && x <= rect.right && y >= rect.top - 1 && y <= rect.bottom + 1) return id;
    }
  }
  return null;
}
