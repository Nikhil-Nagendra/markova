import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { History as HistoryIcon, RotateCcw, X } from "lucide-react";
import { api, type Version } from "../lib/ipc";
import { diffLines, withContext } from "../lib/diff";
import { timeAgo } from "../lib/format";

function when(ms: number) {
  return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * Earlier versions of a file. Markova keeps the previous content each time it
 * saves (30 days). Restoring saves the old text, so the replaced version is
 * itself kept and nothing is ever lost.
 */
export function VersionHistory({
  path,
  name,
  current,
  dirty,
  onRestore,
  onClose,
}: {
  path: string;
  name: string;
  current: string;
  dirty: boolean;
  onRestore: (content: string, savedAt: number) => void;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [sel, setSel] = useState<Version | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [view, setView] = useState<"changes" | "full">("changes");

  useEffect(() => {
    api
      .listVersions(path)
      .then((v) => {
        setVersions(v);
        setSel(v[0] ?? null);
      })
      .catch(() => setVersions([]));
  }, [path]);

  useEffect(() => {
    setText(null);
    if (sel) api.readVersion(path, sel.id).then(setText).catch(() => setText(""));
  }, [sel, path]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const diff = useMemo(() => (text === null ? null : diffLines(text, current)), [text, current]);
  const changes = diff ? diff.filter((l) => l.kind !== "same").length : 0;

  return (
    <div className="overlay dim" onPointerDown={onClose}>
      <motion.div
        className="history"
        role="dialog"
        aria-label="Version history"
        initial={{ opacity: 0, y: 8, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <header className="history-head">
          <div>
            <h2>Version history</h2>
            <p className="muted small">{name} · Markova keeps the previous version each time you save, for 30 days</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>
        {versions && versions.length === 0 ? (
          <div className="history-empty">
            <HistoryIcon size={20} strokeWidth={1.5} aria-hidden />
            <p>No earlier versions yet. They appear here after you save changes to this file in Markova.</p>
          </div>
        ) : (
          <div className="history-body">
            <ol className="history-list">
              <li className="history-now">
                <span>Current</span>
                <span className="muted small">What you see now</span>
              </li>
              {versions?.map((v) => (
                <li key={v.id}>
                  <button type="button" className={sel?.id === v.id ? "is-on" : ""} onClick={() => setSel(v)}>
                    <span>{when(v.savedAt)}</span>
                    <span className="muted small">{timeAgo(v.savedAt)}</span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="history-main">
              <div className="history-tools">
                <div className="seg" role="group" aria-label="View">
                  <button type="button" className={view === "changes" ? "is-on" : ""} onClick={() => setView("changes")}>
                    Changes
                  </button>
                  <button type="button" className={view === "full" ? "is-on" : ""} onClick={() => setView("full")}>
                    Full text
                  </button>
                </div>
                <span className="muted small">
                  {diff ? (changes ? `${changes} changed ${changes === 1 ? "line" : "lines"} since this version` : "Same as current") : ""}
                </span>
              </div>
              <div className="history-text">
                {text === null ? null : view === "full" || !diff ? (
                  <pre>{text}</pre>
                ) : (
                  <pre>
                    {withContext(diff).map((l, i) =>
                      l.kind === "gap" ? (
                        <div key={i} className="d-gap">
                          {l.count} unchanged {l.count === 1 ? "line" : "lines"}
                        </div>
                      ) : (
                        <div key={i} className={`d-${l.kind}`}>
                          <span className="d-sign">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>
                          {l.text || " "}
                        </div>
                      ),
                    )}
                  </pre>
                )}
              </div>
              <footer className="history-foot">
                <span className="muted small">
                  {view === "changes" ? (
                    <>
                      <span className="d-legend d-del">−</span> only in this version <span className="d-legend d-add">+</span> added since
                    </>
                  ) : null}
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!sel || text === null || !changes}
                  onClick={() => sel && text !== null && onRestore(text, sel.savedAt)}
                  title={dirty ? "Your unsaved edits will be replaced" : undefined}
                >
                  <RotateCcw size={14} strokeWidth={1.5} />
                  Restore this version
                </button>
              </footer>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
