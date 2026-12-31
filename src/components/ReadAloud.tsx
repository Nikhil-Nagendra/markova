import { useEffect, useRef, useState } from "react";
import { Pause, Play, Square, SkipForward } from "lucide-react";
import { useSettings } from "../lib/settings";

/**
 * Read aloud with the operating system's own voices.
 * Only voices with `localService === true` are used: some browsers offer
 * "online" voices that send text to a server, and those are never picked.
 */
export function localVoices(): SpeechSynthesisVoice[] {
  if (typeof speechSynthesis === "undefined") return [];
  return speechSynthesis.getVoices().filter((v) => v.localService);
}

export function ReadAloud({ root, scroller, onClose }: { root: HTMLElement | null; scroller: HTMLElement | null; onClose: () => void }) {
  const [s, set] = useSettings();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(localVoices());
  const [paused, setPaused] = useState(false);
  const [index, setIndex] = useState(0);
  const blocks = useRef<HTMLElement[]>([]);
  const active = useRef<HTMLElement | null>(null);
  const stopped = useRef(false);

  useEffect(() => {
    const update = () => setVoices(localVoices());
    speechSynthesis.addEventListener?.("voiceschanged", update);
    return () => speechSynthesis.removeEventListener?.("voiceschanged", update);
  }, []);

  const mark = (el: HTMLElement | null) => {
    active.current?.classList.remove("is-speaking");
    active.current = el;
    if (el) {
      el.classList.add("is-speaking");
      if (scroller) {
        const r = el.getBoundingClientRect();
        const sr = scroller.getBoundingClientRect();
        if (r.top < sr.top + 60 || r.bottom > sr.bottom - 60) scroller.scrollBy({ top: r.top - sr.top - sr.height / 3, behavior: "smooth" });
      }
    }
  };

  const speakFrom = (i: number) => {
    speechSynthesis.cancel();
    const list = blocks.current;
    if (i >= list.length) {
      mark(null);
      onClose();
      return;
    }
    const el = list[i];
    const text = (el.innerText || "").trim();
    setIndex(i);
    if (!text) return speakFrom(i + 1);
    const u = new SpeechSynthesisUtterance(text);
    const voice = voices.find((v) => v.voiceURI === s.voice) ?? voices.find((v) => v.default) ?? voices[0];
    if (!voice) {
      mark(null);
      return;
    }
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = s.rate;
    u.onend = () => {
      if (!stopped.current) speakFrom(i + 1);
    };
    mark(el);
    speechSynthesis.speak(u);
  };

  useEffect(() => {
    if (!root || !voices.length) return;
    stopped.current = false;
    blocks.current = Array.from(root.querySelectorAll<HTMLElement>(":scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > ul > li, :scope > ol > li, :scope > blockquote, :scope > aside, :scope > .table-wrap"));
    // Start at the first block visible on screen.
    const top = scroller?.getBoundingClientRect().top ?? 0;
    const start = Math.max(0, blocks.current.findIndex((b) => b.getBoundingClientRect().bottom > top + 40));
    speakFrom(start);
    return () => {
      stopped.current = true;
      speechSynthesis.cancel();
      mark(null);
    };
    // Restart only when the document or voice set changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, voices.length, s.voice, s.rate]);

  if (!voices.length)
    return (
      <div className="speech-bar">
        <span>No offline voices are installed on this computer</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <Square size={14} strokeWidth={1.5} />
        </button>
      </div>
    );

  return (
    <div className="speech-bar" role="region" aria-label="Read aloud">
      <button
        type="button"
        className="icon-btn"
        aria-label={paused ? "Resume" : "Pause"}
        onClick={() => {
          if (paused) speechSynthesis.resume();
          else speechSynthesis.pause();
          setPaused(!paused);
        }}
      >
        {paused ? <Play size={16} strokeWidth={1.5} /> : <Pause size={16} strokeWidth={1.5} />}
      </button>
      <button type="button" className="icon-btn" aria-label="Skip paragraph" onClick={() => speakFrom(index + 1)}>
        <SkipForward size={16} strokeWidth={1.5} />
      </button>
      <select value={s.voice} onChange={(e) => set({ voice: e.target.value })} aria-label="Voice">
        <option value="">Default voice</option>
        {voices.map((v) => (
          <option key={v.voiceURI} value={v.voiceURI}>
            {v.name} ({v.lang})
          </option>
        ))}
      </select>
      <select value={s.rate} onChange={(e) => set({ rate: Number(e.target.value) })} aria-label="Speed">
        {[0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75].map((r) => (
          <option key={r} value={r}>
            {r}×
          </option>
        ))}
      </select>
      <button type="button" className="icon-btn" aria-label="Stop" onClick={onClose}>
        <Square size={14} strokeWidth={1.5} />
      </button>
    </div>
  );
}
