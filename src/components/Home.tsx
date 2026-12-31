import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  BookOpen,
  FilePlus2,
  FolderOpen,
  Folder,
  FileText,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pin,
  PinOff,
  Search,
  X,
  ChevronRight,
  Settings as SettingsIcon,
  Trash2,
  RotateCcw,
} from "lucide-react";
import { api, BIN_DAYS, type Binned, type Library, type Recent, type SearchHit, type TreeNode, isMac, modKey } from "../lib/ipc";
import { playBin, playEmpty, playRestore } from "../lib/sound";
import type { ConfirmSpec } from "./Overlays";
import { timeAgo, folderName, baseName, shortPath } from "../lib/format";

type Props = {
  library: Library;
  setLibrary: (l: Library) => void;
  onOpenPath: (path: string, line?: number) => void;
  onOpenDialog: () => void;
  onOpenFolder: () => void;
  onNew: () => void;
  onGuide: () => void;
  onSettings: () => void;
  folder: string | null;
  setFolder: (f: string | null) => void;
  toast: (msg: string, action?: { label: string; run: () => void }) => void;
  confirm: (spec: ConfirmSpec) => void;
};

const ease = [0.22, 1, 0.36, 1] as const;

function Ribbon({ className = "" }: { className?: string }) {
  return (
    <svg className={`ribbon ${className}`} width="12" height="18" viewBox="0 0 12 18" aria-hidden>
      <path d="M0 0h12v18l-6-5.2L0 18z" fill="currentColor" />
    </svg>
  );
}

function Card({ r, onOpen, onMenu, index }: { r: Recent; onOpen: () => void; onMenu: (e: React.MouseEvent) => void; index: number }) {
  const reduced = useReducedMotion();
  const reading = r.progress > 0.02 && r.progress < 0.97;
  return (
    <motion.div
      className="card"
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease, delay: Math.min(index, 6) * 0.045 }}
    >
      <button type="button" className="card-body" onClick={onOpen} onContextMenu={onMenu} title={shortPath(r.path)}>
        <span className="card-title">{r.title || r.name}</span>
        <span className="card-preview">{r.preview || "No text yet"}</span>
        <span className="card-meta">
          <span className="card-folder">{folderName(r.path) || "/"}</span>
          <span className="dot" aria-hidden>·</span>
          <span>{timeAgo(r.openedAt)}</span>
        </span>
        {reading && (
          <span className="card-progress" aria-label={`Read ${Math.round(r.progress * 100)}%`}>
            <span style={{ width: `${r.progress * 100}%` }} />
          </span>
        )}
      </button>
      {r.pinned && <Ribbon className="card-ribbon" />}
      <button type="button" className="card-more icon-btn" aria-label="More" onClick={onMenu}>
        <MoreHorizontal size={16} strokeWidth={1.5} />
      </button>
    </motion.div>
  );
}

function Row({ r, onOpen, onMenu }: { r: Recent; onOpen: () => void; onMenu: (e: React.MouseEvent) => void }) {
  return (
    <div className="row">
      <button type="button" className="row-body" onClick={onOpen} onContextMenu={onMenu} title={shortPath(r.path)}>
        <FileText size={16} strokeWidth={1.5} className="row-icon" aria-hidden />
        <span className="row-title">{r.title || r.name}</span>
        <span className="row-path">{shortPath(r.path)}</span>
        <span className="row-words">{r.words.toLocaleString()} words</span>
        <span className="row-time">{timeAgo(r.openedAt)}</span>
      </button>
      {r.pinned && <Ribbon className="row-ribbon" />}
      <button type="button" className="icon-btn" aria-label="More" onClick={onMenu}>
        <MoreHorizontal size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}

function TreeView({ node, onOpen, depth = 0 }: { node: TreeNode; onOpen: (p: string) => void; depth?: number }) {
  const [open, setOpen] = useState(depth < 1);
  if (!node.isDir)
    return (
      <button type="button" className="tree-file" style={{ paddingLeft: 12 + depth * 16 }} onClick={() => onOpen(node.path)}>
        <FileText size={16} strokeWidth={1.5} aria-hidden />
        <span>{node.name.replace(/\.(md|markdown|mdx?|mdown|mkdn?|mdwn)$/i, "")}</span>
      </button>
    );
  return (
    <div className="tree-dir">
      {depth > 0 && (
        <button type="button" className="tree-folder" style={{ paddingLeft: 12 + (depth - 1) * 16 }} onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronRight size={14} strokeWidth={1.5} className={open ? "rot" : ""} aria-hidden />
          <Folder size={16} strokeWidth={1.5} aria-hidden />
          <span>{node.name}</span>
        </button>
      )}
      {(open || depth === 0) && node.children?.map((c) => <TreeView key={c.path} node={c} onOpen={onOpen} depth={depth + 1} />)}
    </div>
  );
}

function FolderView({ path, onOpen, onClose }: { path: string; onOpen: (p: string, line?: number) => void; onClose: () => void }) {
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);

  useEffect(() => {
    setTree(null);
    setError(null);
    api.folderTree(path).then(setTree).catch((e) => setError(String(e)));
  }, [path]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits(null);
      return;
    }
    const t = setTimeout(() => api.searchFolder(path, q).then(setHits).catch(() => setHits([])), 180);
    return () => clearTimeout(t);
  }, [q, path]);

  const count = useMemo(() => {
    let n = 0;
    const walk = (t: TreeNode) => (t.isDir ? t.children?.forEach(walk) : n++);
    if (tree) walk(tree);
    return n;
  }, [tree]);

  return (
    <div className="folder-view">
      <header className="lib-head">
        <div>
          <h1 className="lib-title">{baseName(path)}</h1>
          <p className="lib-sub">
            <span className="mono">{shortPath(path)}</span>
            {tree && <span> · {count} documents</span>}
          </p>
        </div>
        <div className="lib-actions">
          <button type="button" className="btn" onClick={() => api.revealInFolder(path)}>
            {isMac ? "Show in Finder" : "Show in Explorer"}
          </button>
          <button type="button" className="icon-btn" aria-label="Close folder" onClick={onClose}>
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
      </header>
      <label className="search">
        <Search size={16} strokeWidth={1.5} aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in this folder" spellCheck={false} />
        {q && (
          <button type="button" className="icon-btn" aria-label="Clear" onClick={() => setQ("")}>
            <X size={14} strokeWidth={1.5} />
          </button>
        )}
      </label>
      {error && <p className="lib-empty">{error}</p>}
      {hits ? (
        <div className="hits">
          {hits.length === 0 && <p className="lib-empty">No matches for “{q}”</p>}
          {hits.map((h, i) => (
            <button type="button" key={h.path + h.line + i} className="hit" onClick={() => onOpen(h.path, h.line)}>
              <span className="hit-name">
                {h.name}
                {h.line > 0 && <span className="mono muted"> :{h.line}</span>}
              </span>
              {h.snippet && <span className="hit-snippet">{highlight(h.snippet, q)}</span>}
            </button>
          ))}
        </div>
      ) : (
        tree && (
          <div className="tree">
            {count === 0 ? <p className="lib-empty">No Markdown files in this folder</p> : <TreeView node={tree} onOpen={(p) => onOpen(p)} />}
          </div>
        )
      )}
    </div>
  );
}

function highlight(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

const DAY = 24 * 3600_000;

function BinView({ library, setLibrary, toast, confirm }: Pick<Props, "library" | "setLibrary" | "toast" | "confirm">) {
  const items = library.bin;
  const restore = async (b: Binned) => {
    setLibrary(await api.restoreFromBin(b.kind, b.path));
    playRestore();
    toast(`${b.kind === "folder" ? baseName(b.path) : b.recent?.title || baseName(b.path)} is back in your library`);
  };
  const purge = async (b: Binned) => {
    setLibrary(await api.purgeFromBin(b.kind, b.path));
    playEmpty();
  };
  return (
    <div className="bin-view">
      <header className="lib-head">
        <div>
          <h1 className="lib-title">Bin</h1>
          <p className="lib-sub">Removed items stay here for {BIN_DAYS} days. Your files on disk are never deleted.</p>
        </div>
        {items.length > 0 && (
          <div className="lib-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                confirm({
                  title: "Empty the bin?",
                  body: `${items.length} ${items.length === 1 ? "item" : "items"} will be removed from Markova for good. The files themselves stay on your disk.`,
                  actions: [
                    {
                      label: "Empty bin",
                      kind: "danger",
                      run: async () => {
                        setLibrary(await api.emptyBin());
                        playEmpty();
                      },
                    },
                  ],
                })
              }
            >
              Empty bin
            </button>
          </div>
        )}
      </header>
      {items.length === 0 ? (
        <div className="bin-empty">
          <Trash2 size={20} strokeWidth={1.5} aria-hidden />
          <p>The bin is empty</p>
        </div>
      ) : (
        <div className="rows">
          {items.map((b) => {
            const left = Math.max(0, Math.ceil((b.removedAt + BIN_DAYS * DAY - Date.now()) / DAY));
            return (
              <div className="row bin-row" key={b.kind + b.path}>
                <div className="row-body bin-body" title={shortPath(b.path)}>
                  {b.kind === "folder" ? <Folder size={16} strokeWidth={1.5} className="row-icon" aria-hidden /> : <FileText size={16} strokeWidth={1.5} className="row-icon" aria-hidden />}
                  <span className="row-title">{b.kind === "folder" ? baseName(b.path) : b.recent?.title || baseName(b.path)}</span>
                  <span className="row-path">{shortPath(b.path)}</span>
                  <span className="row-time">
                    Removed {timeAgo(b.removedAt).toLowerCase()} · {left === 1 ? "1 day left" : `${left} days left`}
                  </span>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => restore(b)}>
                  <RotateCcw size={14} strokeWidth={1.5} aria-hidden />
                  Restore
                </button>
                <button type="button" className="icon-btn" aria-label="Delete now" title="Delete now" onClick={() => purge(b)}>
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EmptyLibrary({ onOpenDialog, onOpenFolder, onGuide }: Pick<Props, "onOpenDialog" | "onOpenFolder" | "onGuide">) {
  const reduced = useReducedMotion();
  return (
    <div className="empty">
      <motion.div className="empty-copy" initial={reduced ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease }}>
        <h1>Read your Markdown files like a well-set book</h1>
        <p>Open a file or a whole folder. Markova works offline and keeps everything on this computer.</p>
        <div className="empty-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={onOpenDialog}>
            Open file
            <kbd>{modKey}O</kbd>
          </button>
          <button type="button" className="btn btn-lg" onClick={onOpenFolder}>
            Open folder
          </button>
        </div>
        <button type="button" className="text-link" onClick={onGuide}>
          Read the welcome guide
        </button>
        <p className="empty-hint">You can also drop files onto this window, or use Open With from {isMac ? "Finder" : "File Explorer"}.</p>
      </motion.div>
      <motion.div
        className="empty-visual"
        aria-hidden
        initial={reduced ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease, delay: 0.08 }}
      >
        <div className="sheet sheet-back" />
        <div className="sheet">
          <Ribbon className="sheet-ribbon" />
          <div className="sheet-kicker">field-notes.md</div>
          <div className="sheet-h1">Notes from the coast</div>
          <p>The tide came in faster than the chart promised. By four the causeway was gone and the gulls had the island to themselves.</p>
          <div className="sheet-callout">
            <b>Tip</b> Low water at 06:12, plan the crossing an hour before.
          </div>
          <div className="sheet-h2">Packing list</div>
          <ul>
            <li className="done">Tide tables</li>
            <li className="done">Wool socks, two pairs</li>
            <li>Thermos and a paper map</li>
          </ul>
          <div className="sheet-math">
            <i>t</i> = <i>d</i> / <i>v</i> ≈ 42 min
          </div>
        </div>
      </motion.div>
    </div>
  );
}

export function Home(props: Props) {
  const { library, setLibrary, folder, setFolder } = props;
  const [q, setQ] = useState("");
  const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem("markova.view") as "grid" | "list") || "grid");
  const [menu, setMenu] = useState<{ r: Recent; x: number; y: number } | null>(null);
  const [section, setSection] = useState<"all" | "pinned" | "bin">("all");

  const binRecent = async (r: Recent) => {
    setLibrary(await api.forgetRecent(r.path));
    playBin();
    props.toast(`Moved ${r.title || r.name} to the bin`, {
      label: "Undo",
      run: async () => {
        setLibrary(await api.restoreFromBin("recent", r.path));
        playRestore();
      },
    });
  };
  const searchRef = useRef<HTMLInputElement>(null);
  const [textHits, setTextHits] = useState<SearchHit[] | null>(null);

  // Typing three or more characters also searches the text inside every file.
  useEffect(() => {
    setTextHits(null);
    if (q.trim().length < 3 || !("__TAURI_INTERNALS__" in window)) return;
    let live = true;
    const t = setTimeout(() => api.searchEverything(q.trim()).then((h) => live && setTextHits(h)).catch(() => {}), 220);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  useEffect(() => localStorage.setItem("markova.view", view), [view]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    let list = library.recents;
    if (section === "pinned") list = list.filter((r) => r.pinned);
    if (!s) return list;
    return list.filter((r) => (r.title + " " + r.name + " " + r.path + " " + r.preview).toLowerCase().includes(s));
  }, [library.recents, q, section]);
  const pinned = filtered.filter((r) => r.pinned);
  const rest = section === "pinned" ? [] : filtered.filter((r) => !r.pinned);

  const openMenu = (r: Recent) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ r, x: e.type === "contextmenu" ? e.clientX : rect.right - 200, y: e.type === "contextmenu" ? e.clientY : rect.bottom + 4 });
  };

  const renderList = (list: Recent[], offset = 0) =>
    view === "grid" ? (
      <div className="cards">
        {list.map((r, i) => (
          <Card key={r.path} r={r} index={i + offset} onOpen={() => props.onOpenPath(r.path)} onMenu={openMenu(r)} />
        ))}
      </div>
    ) : (
      <div className="rows">
        {list.map((r) => (
          <Row key={r.path} r={r} onOpen={() => props.onOpenPath(r.path)} onMenu={openMenu(r)} />
        ))}
      </div>
    );

  const hasAny = library.recents.length > 0;

  return (
    <div className="home">
      <aside className="side">
        <div className="side-top" data-tauri-drag-region />
        <div className="brand" data-tauri-drag-region>
          <span>Markova</span>
        </div>
        <nav className="side-nav">
          <button type="button" className={`nav-row ${!folder && section === "all" ? "is-active" : ""}`} onClick={() => (setFolder(null), setSection("all"))}>
            <BookOpen size={16} strokeWidth={1.5} aria-hidden />
            <span>Library</span>
            <span className="nav-count">{library.recents.length || ""}</span>
          </button>
          <button type="button" className={`nav-row ${!folder && section === "pinned" ? "is-active" : ""}`} onClick={() => (setFolder(null), setSection("pinned"))}>
            <Pin size={16} strokeWidth={1.5} aria-hidden />
            <span>Pinned</span>
            <span className="nav-count">{library.recents.filter((r) => r.pinned).length || ""}</span>
          </button>
          <div className="nav-label">Folders</div>
          {library.folders.map((f) => (
            <div className="nav-folder" key={f}>
              <button type="button" className={`nav-row ${folder === f ? "is-active" : ""}`} onClick={() => setFolder(f)} title={shortPath(f)}>
                <Folder size={16} strokeWidth={1.5} aria-hidden />
                <span>{baseName(f)}</span>
              </button>
              <button
                type="button"
                className="icon-btn nav-x"
                aria-label={`Remove ${baseName(f)}`}
                onClick={async () => {
                  setLibrary(await api.forgetFolder(f));
                  playBin();
                  if (folder === f) setFolder(null);
                  props.toast(`Moved ${baseName(f)} to the bin`, {
                    label: "Undo",
                    run: async () => {
                      setLibrary(await api.restoreFromBin("folder", f));
                      playRestore();
                    },
                  });
                }}
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          ))}
          <button type="button" className="nav-row nav-add" onClick={props.onOpenFolder}>
            <FolderOpen size={16} strokeWidth={1.5} aria-hidden />
            <span>Open folder...</span>
          </button>
        </nav>
        <div className="side-bottom">
          <button type="button" className={`nav-row ${!folder && section === "bin" ? "is-active" : ""}`} onClick={() => (setFolder(null), setSection("bin"))}>
            <Trash2 size={16} strokeWidth={1.5} aria-hidden />
            <span>Bin</span>
            <span className="nav-count">{library.bin.length || ""}</span>
          </button>
          <button type="button" className="nav-row" onClick={props.onGuide}>
            <FileText size={16} strokeWidth={1.5} aria-hidden />
            <span>Welcome guide</span>
          </button>
          <button type="button" className="nav-row" onClick={props.onSettings}>
            <SettingsIcon size={16} strokeWidth={1.5} aria-hidden />
            <span>Appearance</span>
          </button>
          <div className="side-privacy">
            Offline · files never leave this computer
          </div>
        </div>
      </aside>

      <main className="lib" data-tauri-drag-region>
        <div className="lib-drag" data-tauri-drag-region />
        {folder ? (
          <FolderView path={folder} onOpen={props.onOpenPath} onClose={() => setFolder(null)} />
        ) : section === "bin" ? (
          <BinView library={library} setLibrary={setLibrary} toast={props.toast} confirm={props.confirm} />
        ) : !hasAny ? (
          <EmptyLibrary onOpenDialog={props.onOpenDialog} onOpenFolder={props.onOpenFolder} onGuide={props.onGuide} />
        ) : (
          <>
            <header className="lib-head">
              <div>
                <h1 className="lib-title">{section === "pinned" ? "Pinned" : "Library"}</h1>
                <p className="lib-sub">
                  {library.recents.length} {library.recents.length === 1 ? "document" : "documents"} opened on this computer
                </p>
              </div>
              <div className="lib-actions">
                <button type="button" className="btn" onClick={props.onNew}>
                  <FilePlus2 size={16} strokeWidth={1.5} aria-hidden />
                  New
                </button>
                <button type="button" className="btn btn-primary" onClick={props.onOpenDialog}>
                  Open
                  <kbd>{modKey}O</kbd>
                </button>
              </div>
            </header>
            <div className="lib-tools">
              <label className="search">
                <Search size={16} strokeWidth={1.5} aria-hidden />
                <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter, or search inside your files" spellCheck={false} />
                {q && (
                  <button type="button" className="icon-btn" aria-label="Clear" onClick={() => setQ("")}>
                    <X size={14} strokeWidth={1.5} />
                  </button>
                )}
              </label>
              <div className="seg" role="group" aria-label="View">
                <button type="button" className={view === "grid" ? "is-on" : ""} onClick={() => setView("grid")} aria-label="Grid">
                  <LayoutGrid size={16} strokeWidth={1.5} />
                </button>
                <button type="button" className={view === "list" ? "is-on" : ""} onClick={() => setView("list")} aria-label="List">
                  <List size={16} strokeWidth={1.5} />
                </button>
              </div>
            </div>
            {pinned.length > 0 && (
              <section className="lib-section">
                {section === "all" && <h2 className="lib-h2">Pinned</h2>}
                {renderList(pinned)}
              </section>
            )}
            {rest.length > 0 && (
              <section className="lib-section">
                <div className="lib-h2-row">
                  <h2 className="lib-h2">Recent</h2>
                  <button
                    type="button"
                    className="text-link quiet"
                    onClick={async () => {
                      setLibrary(await api.clearRecents());
                      playEmpty();
                      props.toast(`Recent files moved to the bin for ${BIN_DAYS} days, pinned files kept`, {
                        label: "Open bin",
                        run: () => setSection("bin"),
                      });
                    }}
                  >
                    Clear
                  </button>
                </div>
                {renderList(rest, pinned.length)}
              </section>
            )}
            {textHits && textHits.length > 0 && (
              <section className="lib-section">
                <h2 className="lib-h2">Inside your files</h2>
                <div className="hits">
                  {textHits.slice(0, 50).map((h, i) => (
                    <button type="button" key={h.path + h.line + i} className="hit" onClick={() => props.onOpenPath(h.path, h.line || undefined)}>
                      <span className="hit-name">
                        {h.name}
                        {h.line > 0 && <span className="mono muted"> :{h.line}</span>}
                      </span>
                      {h.snippet && <span className="hit-snippet">{highlight(h.snippet, q.trim())}</span>}
                    </button>
                  ))}
                </div>
              </section>
            )}
            {filtered.length === 0 && !(textHits && textHits.length) && <p className="lib-empty">{section === "pinned" && !q ? "Pin a document to keep it here" : `Nothing matches “${q}”`}</p>}
          </>
        )}
      </main>

      {menu && (
        <div className="menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 160) }} onPointerDown={(e) => e.stopPropagation()} role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              setLibrary(await api.setPinned(menu.r.path, !menu.r.pinned));
              setMenu(null);
            }}
          >
            {menu.r.pinned ? <PinOff size={16} strokeWidth={1.5} /> : <Pin size={16} strokeWidth={1.5} />}
            {menu.r.pinned ? "Unpin" : "Pin"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              api.revealInFolder(menu.r.path).catch((e) => props.toast(String(e)));
              setMenu(null);
            }}
          >
            <FolderOpen size={16} strokeWidth={1.5} />
            {isMac ? "Show in Finder" : "Show in Explorer"}
          </button>
          <div className="menu-sep" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              binRecent(menu.r);
              setMenu(null);
            }}
          >
            <Trash2 size={16} strokeWidth={1.5} />
            Move to bin
          </button>
        </div>
      )}
    </div>
  );
}
