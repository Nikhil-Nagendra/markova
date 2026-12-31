/*
 * Adapted from React Bits "ChapterRail" by David Haz (https://reactbits.dev).
 * Licensed under MIT + Commons Clause, see ./LICENSE.md. Used as part of Markova.
 *
 * Changes for Markova: chapters are document sections and "time" is the
 * scroll position, the layout is a single compact row, colors come from the
 * app's theme tokens and the label is formatted by the caller.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { AnimatePresence, motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import "./ChapterRail.css";

export interface Chapter {
  title: string;
  start: number;
}

export interface ChapterRailProps {
  chapters: readonly Chapter[];
  duration: number;
  value: number;
  onChange: (position: number) => void;
  format: (position: number) => string;
  height?: number;
  gap?: number;
  ariaLabel?: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export default function ChapterRail({
  chapters,
  duration,
  value,
  onChange,
  format,
  height = 4,
  gap = 3,
  ariaLabel = "Reading position",
}: ChapterRailProps) {
  const total = Math.max(1, duration);
  const parts = useMemo(() => {
    const list = chapters.filter((c) => c.start >= 0 && c.start < total).sort((a, b) => a.start - b.start);
    if (!list.length || list[0].start > 0) list.unshift({ title: "Beginning", start: 0 });
    return list.filter((c, i) => !i || c.start !== list[i - 1].start);
  }, [chapters, total]);
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState(false);
  const drag = useRef<number | null>(null);
  const reduced = useReducedMotion();
  const time = clamp(value, 0, total);
  const at = (s: number) => parts.reduce((cur, c, i) => (c.start <= s ? i : cur), 0);
  const index = at(time);
  const peek = clamp(hover ?? time, 0, total);
  const peekIndex = at(peek);
  const visible = hover !== null || focus;
  const follow = useSpring(0, { stiffness: 580, damping: 39, mass: 0.72 });
  const left = useTransform(follow, (v) => `clamp(90px, ${v}%, 100% - 90px)`);

  const previewAt = (pos: number) => {
    const percent = (100 * pos) / total;
    if (reduced || hover === null) follow.jump(percent);
    else follow.set(percent);
    setHover(pos);
  };

  const locate = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / rect.width, 0, 1) * total;
    const near = parts.find((c) => (Math.abs(x - c.start) * rect.width) / total < 5);
    return near ? near.start : x;
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = total / 50;
    const keys: Record<string, number> = {
      ArrowLeft: time - step,
      ArrowRight: time + step,
      Home: 0,
      End: total,
      PageUp: parts[Math.max(index - 1, 0)].start,
      PageDown: parts[Math.min(parts.length - 1, index + 1)].start,
    };
    if (!(event.key in keys)) return;
    event.preventDefault();
    setHover(null);
    onChange(clamp(keys[event.key], 0, total));
  };

  return (
    <div className="chapter-rail">
      <AnimatePresence>
        {visible && (
          <motion.div
            key="preview"
            aria-hidden="true"
            className="chapter-preview"
            initial={{ opacity: 0, y: reduced ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduced ? 0 : 4 }}
            transition={{ duration: reduced ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
            style={{ left: hover === null ? `clamp(90px, ${(100 * time) / total}%, 100% - 90px)` : left }}
          >
            <span className="chapter-title">{parts[peekIndex].title}</span>
            <span className="chapter-clock">{format(peek)}</span>
          </motion.div>
        )}
      </AnimatePresence>
      <div
        className="chapter-track"
        role="slider"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.round(total)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${parts[index].title}, ${format(time)}`}
        tabIndex={0}
        onKeyDown={keyDown}
        onFocus={(e) => setFocus(e.currentTarget.matches(":focus-visible"))}
        onBlur={() => setFocus(false)}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          drag.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          const next = locate(e);
          previewAt(next);
          onChange(next);
        }}
        onPointerMove={(e) => {
          if (!e.isPrimary) return;
          const next = locate(e);
          previewAt(next);
          if (drag.current === e.pointerId) onChange(next);
        }}
        onPointerLeave={() => {
          if (drag.current === null) setHover(null);
        }}
        onPointerUp={(e) => {
          if (drag.current !== e.pointerId) return;
          drag.current = null;
          onChange(locate(e));
          if (e.pointerType !== "mouse") setHover(null);
        }}
        onLostPointerCapture={(e) => {
          if (drag.current === e.pointerId) {
            drag.current = null;
            setHover(null);
          }
        }}
      >
        <div className="chapter-segments">
          {parts.map((part, i) => {
            const span = (parts[i + 1]?.start ?? total) - part.start;
            const hot = visible && peekIndex === i;
            return (
              <motion.span
                className="chapter-section"
                key={`${part.start}-${i}`}
                initial={false}
                animate={{ height: height + (hot ? 3 : 0) }}
                transition={{ duration: reduced ? 0 : 0.14 }}
                style={{
                  left: `${(100 * part.start) / total}%`,
                  width: `${(100 * span) / total}%`,
                  clipPath: `inset(0 ${i === parts.length - 1 ? 0 : gap / 2}px 0 ${i === 0 ? 0 : gap / 2}px round 99px)`,
                }}
              >
                <span className="chapter-progress" style={{ width: `${100 * clamp((time - part.start) / span, 0, 1)}%` }} />
                {hot && <span className="chapter-ghost" style={{ width: `${100 * clamp((peek - part.start) / span, 0, 1)}%` }} />}
              </motion.span>
            );
          })}
        </div>
        <motion.span
          className="chapter-thumb"
          style={{ left: `${(100 * time) / total}%` }}
          initial={false}
          animate={{ scale: !reduced && visible ? 1.25 : 1 }}
          transition={{ type: "spring", stiffness: 470, damping: 27 }}
        />
      </div>
    </div>
  );
}
