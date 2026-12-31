import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type MouseEvent } from "react";
import type { Parsed, Heading } from "../lib/markdown";
import type { Settings } from "../lib/settings";
import { Rendered } from "./Rendered";
import { Properties } from "./Properties";
import ChapterRail from "../vendor/react-bits/ChapterRail";
import { useHighlights, HighlightList } from "./Highlights";

export type ReaderHandle = {
  scroller: HTMLDivElement | null;
  prose: HTMLElement | null;
  scrollToId: (id: string) => void;
  scrollToLine: (line: number, smooth?: boolean) => void;
  topLine: () => number;
};

type Props = {
  parsed: Parsed;
  docPath: string | null;
  title: string;
  settings: Settings;
  focusMode: boolean;
  showOutline: boolean;
  compact?: boolean;
  initialProgress?: number;
  onProgress?: (p: number) => void;
  onToggleTask?: (line: number) => void;
  onLink: (href: string, el: HTMLAnchorElement) => void;
  onWiki: (name: string, anchor: string) => void;
  onExternal: (url: string) => void;
  onImage: (src: string, alt: string) => void;
  onHoverLink: (href: string | null) => void;
  onScrollLine?: (line: number) => void;
  footer?: React.ReactNode;
  toast?: (msg: string) => void;
};

function useActiveHeading(scroller: HTMLDivElement | null, headings: Heading[]) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!scroller) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const top = scroller.getBoundingClientRect().top + 96;
      let current: string | null = headings[0]?.id ?? null;
      for (const h of headings) {
        const el = scroller.querySelector(`#${CSS.escape(h.id)}`);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= top) current = h.id;
        else break;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [scroller, headings]);
  return active;
}

export const Reader = forwardRef<ReaderHandle, Props>(function Reader(props, ref) {
  const { parsed, settings, focusMode, showOutline } = props;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const proseRef = useRef<HTMLElement>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [proseEl, setProseEl] = useState<HTMLElement | null>(null);
  const [tab, setTab] = useState<"contents" | "highlights">("contents");
  const [pos, setPos] = useState({ top: 0, max: 1 });
  const [chapters, setChapters] = useState<{ title: string; start: number }[]>([]);
  const restored = useRef(false);
  const progressTimer = useRef<number>(0);
  const active = useActiveHeading(scroller, parsed.headings);

  useEffect(() => {
    setScroller(scrollerRef.current);
    setProseEl(proseRef.current);
  }, []);
  const hl = useHighlights({ docPath: props.docPath, prose: proseEl, scroller, version: parsed, toast: props.toast });

  const scrollToEl = useCallback((el: Element | null, smooth = true) => {
    const s = scrollerRef.current;
    if (!el || !s) return;
    const y = el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop - 72;
    s.scrollTo({ top: Math.max(0, y), behavior: smooth ? "smooth" : "auto" });
  }, []);

  const scrollToId = useCallback(
    (id: string) => {
      const s = scrollerRef.current;
      if (!s) return;
      const el = s.querySelector(`#${CSS.escape(id)}`) ?? s.querySelector(`#${CSS.escape("user-content-" + id)}`);
      scrollToEl(el);
    },
    [scrollToEl],
  );

  const scrollToLine = useCallback(
    (line: number, smooth = false) => {
      const s = scrollerRef.current;
      if (!s) return;
      const blocks = Array.from(s.querySelectorAll<HTMLElement>(".prose > [data-line]"));
      let best: HTMLElement | null = null;
      for (const b of blocks) {
        if (Number(b.dataset.line) <= line) best = b;
        else break;
      }
      if (best) scrollToEl(best, smooth);
      else s.scrollTo({ top: 0 });
    },
    [scrollToEl],
  );

  const topLine = useCallback(() => {
    const s = scrollerRef.current;
    if (!s) return 1;
    const top = s.getBoundingClientRect().top + 80;
    let line = 1;
    for (const b of Array.from(s.querySelectorAll<HTMLElement>(".prose > [data-line]"))) {
      if (b.getBoundingClientRect().top <= top) line = Number(b.dataset.line);
      else break;
    }
    return line;
  }, []);

  useImperativeHandle(ref, () => ({ scroller: scrollerRef.current, prose: proseRef.current, scrollToId, scrollToLine, topLine }), [scrollToId, scrollToLine, topLine]);

  // Measure section positions for the reading rail.
  useEffect(() => {
    const s = scrollerRef.current;
    if (!s) return;
    const measure = () => {
      const max = Math.max(1, s.scrollHeight - s.clientHeight);
      setPos({ top: s.scrollTop, max });
      const depth = parsed.headings.some((h) => h.depth === 2) ? 2 : 1;
      const list: { title: string; start: number }[] = [];
      for (const h of parsed.headings) {
        if (h.depth > depth) continue;
        const el = s.querySelector<HTMLElement>(`#${CSS.escape(h.id)}`);
        if (!el) continue;
        const y = el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop - 72;
        list.push({ title: h.text, start: Math.min(max, Math.max(0, y)) });
      }
      setChapters(list);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (proseRef.current) ro.observe(proseRef.current);
    ro.observe(s);
    return () => ro.disconnect();
  }, [parsed]);

  // Restore the reading position once per document.
  useEffect(() => {
    if (restored.current) return;
    const s = scrollerRef.current;
    const p = props.initialProgress ?? 0;
    if (!s) return;
    restored.current = true;
    if (p > 0.01) {
      requestAnimationFrame(() => {
        s.scrollTop = p * Math.max(0, s.scrollHeight - s.clientHeight);
      });
    }
  }, [props.initialProgress]);

  // Focus mode: light up the block nearest the reading line, dim the rest.
  useEffect(() => {
    const s = scrollerRef.current;
    if (!s || !focusMode) return;
    let raf = 0;
    let last: Element | null = null;
    const update = () => {
      raf = 0;
      const mid = s.getBoundingClientRect().top + s.clientHeight * 0.4;
      let best: Element | null = null;
      let dist = Infinity;
      for (const b of Array.from(s.querySelectorAll(".prose > *"))) {
        const r = b.getBoundingClientRect();
        const d = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
        if (d < dist) {
          dist = d;
          best = b;
        }
      }
      if (best !== last) {
        last?.classList.remove("is-focus");
        best?.classList.add("is-focus");
        last = best;
      }
    };
    update();
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    s.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      s.removeEventListener("scroll", onScroll);
      last?.classList.remove("is-focus");
    };
  }, [focusMode, parsed]);

  const onScroll = () => {
    const s = scrollerRef.current;
    if (!s) return;
    const max = Math.max(1, s.scrollHeight - s.clientHeight);
    setPos({ top: s.scrollTop, max });
    window.clearTimeout(progressTimer.current);
    progressTimer.current = window.setTimeout(() => {
      props.onProgress?.(s.scrollTop / max);
      props.onScrollLine?.(topLine());
    }, 300);
  };

  // All clicks inside the document are handled here: the web view itself never navigates.
  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const ext = target.closest<HTMLElement>("[data-external]");
    if (ext) {
      e.preventDefault();
      props.onExternal(ext.dataset.external!);
      return;
    }
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      e.preventDefault();
      const li = target.closest<HTMLElement>("li[data-line]");
      if (li && props.onToggleTask) props.onToggleTask(Number(li.dataset.line));
      return;
    }
    const a = target.closest("a");
    if (!a) return;
    e.preventDefault();
    if (a.dataset.wiki) {
      props.onWiki(a.dataset.wiki, a.dataset.anchor ?? "");
      return;
    }
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      scrollToId(decodeURIComponent(href.slice(1)));
      return;
    }
    props.onLink(href, a);
  };

  const onMouseOver = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return props.onHoverLink(null);
    props.onHoverLink(a.dataset.wiki ? `[[${a.dataset.wiki}]]` : a.getAttribute("href"));
  };

  const style = useMemo(
    () =>
      ({
        "--read-size": `${settings.size}px`,
        "--read-measure": `${settings.width}ch`,
        "--read-leading": settings.leading,
      }) as React.CSSProperties,
    [settings.size, settings.width, settings.leading],
  );

  const outline = parsed.headings.filter((h) => h.depth <= 3);
  const minDepth = Math.min(...outline.map((h) => h.depth), 6);
  const left = Math.max(0, pos.max - pos.top);
  const minutesLeft = Math.ceil((parsed.minutes * left) / Math.max(1, pos.max));

  const hasContents = outline.length > 1;
  const hasHighlights = hl.items.length > 0;
  const side = showOutline && (hasContents || hasHighlights);
  const view = !hasContents ? "highlights" : !hasHighlights ? "contents" : tab;

  return (
    <div className={`reader ${side ? "with-outline" : ""} ${props.compact ? "compact" : ""}`}>
      {side && (
        <nav className="outline" aria-label="Outline">
          {hasContents && hasHighlights ? (
            <div className="outline-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={view === "contents"} className={view === "contents" ? "is-on" : ""} onClick={() => setTab("contents")}>
                Contents
              </button>
              <button type="button" role="tab" aria-selected={view === "highlights"} className={view === "highlights" ? "is-on" : ""} onClick={() => setTab("highlights")}>
                Highlights <span className="nav-count">{hl.items.length}</span>
              </button>
            </div>
          ) : (
            <div className="outline-title">{view === "contents" ? "Contents" : "Highlights"}</div>
          )}
          {view === "highlights" ? (
            <HighlightList api={hl} />
          ) : (
          <ol className="outline-contents">
            {outline.map((h, i) => (
              <li key={h.id + i} style={{ paddingLeft: (h.depth - minDepth) * 12 }}>
                <button type="button" className={active === h.id ? "is-active" : ""} onClick={() => scrollToId(h.id)} title={h.text}>
                  {h.text}
                </button>
              </li>
            ))}
          </ol>
          )}
        </nav>
      )}
      <div className="reader-scroll" ref={scrollerRef} onScroll={onScroll} onClick={onClick} onMouseOver={onMouseOver} onMouseLeave={() => props.onHoverLink(null)}>
        <article
          ref={proseRef}
          className={`prose face-${settings.face} ${props.onToggleTask ? "" : "tasks-locked"} ${focusMode ? "focus-on" : ""} ${settings.justify ? "justify" : ""} ${settings.hyphenate ? "hyphenate" : ""}`}
          style={style}
          lang="en"
        >
          {parsed.frontmatter && <Properties data={parsed.frontmatter} />}
          {parsed.frontmatterError && (
            <div className="fm-error" title={parsed.frontmatterError}>
              The properties block at the top of this file has a formatting error, so it is not shown. {parsed.frontmatterError.split("\n")[0].replace(/:\s*$/, "")}
            </div>
          )}
          <Rendered hast={parsed.hast} docPath={props.docPath} onImage={props.onImage} />
          {!parsed.hast.children.length && <p className="empty-doc">This document is empty</p>}
        </article>
        {props.footer}
        <div className="reader-end" aria-hidden />
        {hl.ui}
      </div>
      {!props.compact && (
        <footer className="rail">
          <span className="rail-meta">
            {parsed.words.toLocaleString()} words
          </span>
          <div className="rail-track">
            <ChapterRail
              chapters={chapters}
              duration={pos.max}
              value={pos.top}
              onChange={(v) => scrollerRef.current?.scrollTo({ top: v })}
              format={(v) => `${Math.round((100 * v) / Math.max(1, pos.max))}%`}
            />
          </div>
          <span className="rail-meta rail-right">{left < 4 ? "Finished" : `${minutesLeft} min left`}</span>
        </footer>
      )}
    </div>
  );
});
