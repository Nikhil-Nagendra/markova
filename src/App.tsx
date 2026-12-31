import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  AlignLeft,
  BookOpen,
  Bold,
  Code,
  Download,
  Eye,
  FileText,
  Focus,
  Italic,
  Link2,
  Lock,
  MoreHorizontal,
  PenLine,
  Columns2,
  Type,
  X,
  Presentation,
  Volume2,
  Search,
  FolderOpen,
  Keyboard,
  Copy,
  FileDown,
  Globe,
  Printer,
  History as HistoryIcon,
} from "lucide-react";
import { api, inTauri, isMac, isPermissionError, modKey, onEvent, toBase64, type Library, type SearchHit } from "./lib/ipc";
import { parseMarkdown, toggleTaskAt } from "./lib/markdown";
import { useSettings, resolvedTheme, THEMES } from "./lib/settings";
import { baseName, stem } from "./lib/format";
import { Home } from "./components/Home";
import { Reader, type ReaderHandle } from "./components/Reader";
import { Editor, type EditorHandle } from "./components/Editor";
import { Palette, type PaletteItem } from "./components/Palette";
import { FindBar } from "./components/FindBar";
import { Appearance } from "./components/Appearance";
import { Present } from "./components/Present";
import { ReadAloud } from "./components/ReadAloud";
import { VersionHistory } from "./components/History";
import { Toasts, Confirm, Lightbox, Shortcuts, type Toast, type ConfirmSpec } from "./components/Overlays";
import welcome from "./welcome.md?raw";

type Mode = "read" | "edit" | "split";
type Tab = {
  id: string;
  path: string | null;
  name: string;
  content: string;
  saved: string;
  readonly: boolean;
  mode: Mode;
  progress: number;
  external: boolean;
  guide?: boolean;
};

const SESSION_KEY = "markova.session.v1";
type SavedSession = {
  tabs: { path?: string; guide?: boolean; draft?: string; name?: string; mode?: Mode }[];
  active: "home" | { path?: string; guide?: boolean } | null;
};

let tabSeq = 0;
const newId = () => `t${++tabSeq}`;

/** Shortcuts. On macOS inside the app these come from the native menu instead. */
const KEYS: Record<string, string> = {
  "mod+k": "palette",
  "mod+o": "open",
  "mod+shift+o": "open-folder",
  "mod+n": "new",
  "mod+s": "save",
  "mod+shift+s": "save-as",
  "mod+e": "toggle-edit",
  "mod+f": "find",
  "mod+\\": "toggle-outline",
  "mod+shift+f": "toggle-focus",
  "mod+shift+p": "present",
  "mod+p": "export-pdf",
  "mod+shift+c": "copy-rich",
  "mod+=": "zoom-in",
  "mod++": "zoom-in",
  "mod+-": "zoom-out",
  "mod+0": "zoom-reset",
  "mod+shift+t": "theme-next",
  "mod+w": "close-tab",
  "mod+shift+l": "home",
  "mod+/": "shortcuts",
  "ctrl+tab": "next-tab",
  "ctrl+shift+tab": "prev-tab",
  "mod+tab": "next-tab",
  "mod+shift+tab": "prev-tab",
  "mod+,": "settings",
};

function comboOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push("mod");
  if (isMac && e.ctrlKey) parts.push("ctrl");
  if (e.shiftKey) parts.push("shift");
  if (e.altKey) parts.push("alt");
  parts.push(e.key.toLowerCase());
  return parts.join("+");
}

export default function App() {
  const [settings, setSettings] = useSettings();
  const [library, setLibrary] = useState<Library>({ recents: [], folders: [], bin: [] });
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<string>("home");
  const [folder, setFolder] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [palette, setPalette] = useState(false);
  const [find, setFind] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [present, setPresent] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [appearance, setAppearance] = useState<{ right: number; top: number } | null>(null);
  const [menu, setMenu] = useState<{ kind: "export" | "more"; right: number; top: number } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [backlinks, setBacklinks] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState(false);

  const readerRef = useRef<ReaderHandle>(null);
  const editorRef = useRef<EditorHandle>(null);
  const pendingLine = useRef<{ id: string; line: number; anchor?: string } | null>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const libraryRef = useRef(library);
  libraryRef.current = library;

  const active = tabs.find((t) => t.id === activeId) ?? null;
  const deferred = useDeferredValue(active?.content ?? "");
  const parsed = useMemo(() => (active ? parseMarkdown(deferred) : null), [deferred, active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toast = useCallback((text: string, action?: Toast["action"]) => {
    const id = Date.now() + Math.random();
    const close = () => setToasts((t) => t.filter((x) => x.id !== id));
    const wrapped = action && { label: action.label, run: () => (close(), action.run()) };
    // The same message twice in a row is shown once.
    setToasts((t) => [...t.filter((x) => x.text !== text).slice(-2), { id, text, action: wrapped }]);
    setTimeout(close, action ? 6000 : 3200);
  }, []);

  const fail = useCallback((e: unknown) => toast(e instanceof Error ? e.message : String(e)), [toast]);

  // ---------- theme ----------
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolvedTheme(settings.theme);
    };
    apply();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [settings.theme]);

  // ---------- library ----------
  const refreshLibrary = useCallback(() => {
    if (inTauri) api.library().then(setLibrary).catch(() => {});
  }, []);

  const updateTab = useCallback((id: string, patch: Partial<Tab> | ((t: Tab) => Partial<Tab>)) => {
    setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...(typeof patch === "function" ? patch(t) : patch) } : t)));
  }, []);

  const opening = useRef(new Set<string>());
  const permissionHelp = useRef<(path: string) => void>(() => {});
  const openPath = useCallback(
    async (path: string, line?: number, anchor?: string, quiet = false): Promise<string | null> => {
      if (opening.current.has(path)) return null;
      const existing = tabsRef.current.find((t) => t.path === path);
      if (existing) {
        setActiveId(existing.id);
        if (line || anchor) pendingLine.current = { id: existing.id, line: line ?? 0, anchor };
        return existing.id;
      }
      opening.current.add(path);
      try {
        const doc = await api.openDocument(path);
        const rec = libraryRef.current.recents.find((r) => r.path === doc.path);
        const id = newId();
        const tab: Tab = {
          id,
          path: doc.path,
          name: doc.name,
          content: doc.content,
          saved: doc.content,
          readonly: doc.readonly,
          mode: "read",
          progress: line || anchor ? 0 : rec?.progress ?? 0,
          external: false,
        };
        if (line || anchor) pendingLine.current = { id, line: line ?? 0, anchor };
        tabsRef.current = [...tabsRef.current, tab];
        setTabs((ts) => [...ts, tab]);
        setActiveId(id);
        refreshLibrary();
        return id;
      } catch (e) {
        if (quiet) return null;
        if (isPermissionError(e)) permissionHelp.current(path);
        else fail(e);
        refreshLibrary();
        return null;
      } finally {
        opening.current.delete(path);
      }
    },
    [fail, refreshLibrary],
  );

  // macOS blocked the file (protected folder, "Don't Allow" was chosen earlier). Offer ways out.
  permissionHelp.current = (path: string) => {
    const name = baseName(path);
    const dir = path.slice(0, path.length - name.length - 1);
    const folder = baseName(dir) || dir;
    const pick = async () => {
      try {
        const paths = await api.pickDocuments(dir);
        for (const p of paths) await openPath(p);
      } catch (e) {
        fail(e);
      }
    };
    setConfirm({
      title: `Markova isn't allowed to open files in ${folder}`,
      body: isMac
        ? `macOS is blocking access to ${name}, probably because "Don't Allow" was chosen earlier. You can ask macOS to show the permission prompt again, or pick the file yourself, which gives Markova access to that one file.`
        : `Windows is blocking access to ${name}. Pick the file yourself to give Markova access to it, or check the folder's permissions.`,
      actions: [
        ...(isMac
          ? [
              { label: "Privacy settings", run: () => void api.openPrivacySettings().catch(fail) },
              {
                label: "Ask again",
                run: async () => {
                  try {
                    await api.resetFolderPermissions();
                    // Reading the file now makes macOS show its prompt.
                    await openPath(path);
                  } catch (e) {
                    fail(e);
                  }
                },
              },
            ]
          : []),
        { label: "Choose file...", kind: "primary" as const, run: pick },
      ],
    });
  };

  const openDialog = useCallback(async () => {
    try {
      const paths = await api.pickDocuments();
      for (const p of paths) await openPath(p);
    } catch (e) {
      fail(e);
    }
  }, [openPath, fail]);

  const openFolder = useCallback(async () => {
    try {
      const f = await api.pickFolder();
      if (f) {
        refreshLibrary();
        setFolder(f);
        setActiveId("home");
      }
    } catch (e) {
      fail(e);
    }
  }, [fail, refreshLibrary]);

  const newDoc = useCallback(() => {
    const id = newId();
    setTabs((ts) => [...ts, { id, path: null, name: "Untitled.md", content: "", saved: "", readonly: false, mode: "edit", progress: 0, external: false }]);
    setActiveId(id);
  }, []);

  const openGuide = useCallback(() => {
    const g = tabsRef.current.find((t) => t.guide);
    if (g) return setActiveId(g.id);
    const id = newId();
    // Mark it right away so a second call in the same tick finds it.
    tabsRef.current = [...tabsRef.current, { id, guide: true } as Tab];
    setTabs((ts) => [...ts, { id, path: null, name: "Welcome to Markova.md", content: welcome, saved: welcome, readonly: true, mode: "read", progress: 0, external: false, guide: true }]);
    setActiveId(id);
  }, []);

  // ---------- start-up: files from Open With / command line, drag and drop ----------
  useEffect(() => {
    refreshLibrary();
    if (!inTauri) {
      // Browser preview for design work (npm run dev): #guide opens the guide, #library fills sample recents.
      if (import.meta.env.DEV) {
        const h = location.hash;
        if (h.includes("library")) setLibrary(sampleLibrary());
        if (h.includes("guide")) openGuide();
      }
      return;
    }
    // Listeners are registered asynchronously; if this effect is torn down first, drop them as they arrive.
    let cancelled = false;
    const unlisteners: (() => void)[] = [];
    const keep = (u: () => void) => (cancelled ? u() : unlisteners.push(u));
    (async () => {
      keep(await onEvent<string[]>("open-paths", (paths) => paths.forEach((p) => openPath(p))));
      keep(await getCurrentWebview().onDragDropEvent((e) => setDragOver(e.payload.type === "enter" || e.payload.type === "over")));
      keep(await onEvent<{ path: string }>("file-changed", ({ path }) => onFileChanged(path)));
      if (cancelled) return;
      await restoreSession();
      if (cancelled) return;
      const pending = await api.takePendingOpens();
      for (const p of pending) await openPath(p);
    })();
    return () => {
      cancelled = true;
      unlisteners.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- session: reopen last tabs, keep unsaved new documents ----------
  const restored = useRef(false);
  const restoreSession = async () => {
    try {
      setLibrary(await api.library());
      const raw = localStorage.getItem(SESSION_KEY);
      const saved: SavedSession | null = raw ? JSON.parse(raw) : null;
      if (saved?.tabs?.length) {
        const want = saved.active;
        let front: string | null = null;
        let last: string | null = null;
        for (const t of saved.tabs) {
          let id: string | null = null;
          if (t.path) {
            id = await openPath(t.path, undefined, undefined, true);
            if (id && t.mode && t.mode !== "read") updateTab(id, { mode: t.mode });
            if (id && want !== "home" && want?.path === t.path) front = id;
          } else if (t.guide) {
            openGuide();
            id = tabsRef.current.find((x) => x.guide)?.id ?? null;
            if (id && want !== "home" && want?.guide) front = id;
          } else if (typeof t.draft === "string") {
            id = newId();
            const tab: Tab = { id, path: null, name: t.name || "Untitled.md", content: t.draft, saved: "", readonly: false, mode: t.mode ?? "edit", progress: 0, external: false };
            tabsRef.current = [...tabsRef.current, tab];
            setTabs((ts) => [...ts, tab]);
          }
          if (id) last = id;
        }
        setActiveId(want === "home" ? "home" : front ?? last ?? "home");
      }
    } catch {
      /* a broken session never blocks start-up */
    } finally {
      restored.current = true;
    }
  };

  useEffect(() => {
    if (!inTauri || !restored.current) return;
    const t = setTimeout(() => {
      const act = tabs.find((x) => x.id === activeId);
      const data: SavedSession = {
        tabs: tabs.map((x) => (x.path ? { path: x.path, mode: x.mode } : x.guide ? { guide: true } : { draft: x.content, name: x.name, mode: x.mode })),
        active: !act ? "home" : act.path ? { path: act.path } : act.guide ? { guide: true } : null,
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(data));
    }, 400);
    return () => clearTimeout(t);
  }, [tabs, activeId]);

  // Watch every open file for changes made by other apps.
  const watched = tabs.map((t) => t.path).filter(Boolean).join("\n");
  useEffect(() => {
    if (inTauri) api.watchFiles(watched ? watched.split("\n") : []).catch(() => {});
  }, [watched]);

  const reloadTimers = useRef(new Map<string, number>());
  const onFileChanged = (path: string) => {
    // Editors often write in several steps; wait for the file to settle.
    window.clearTimeout(reloadTimers.current.get(path));
    reloadTimers.current.set(
      path,
      window.setTimeout(async () => {
        const tab = tabsRef.current.find((t) => t.path === path);
        if (!tab) return;
        try {
          const doc = await api.reloadDocument(path);
          if (doc.content === tab.saved || doc.content === tab.content) {
            if (doc.content !== tab.saved) updateTab(tab.id, { saved: doc.content });
            return;
          }
          if (tab.content !== tab.saved) updateTab(tab.id, { external: true });
          else {
            updateTab(tab.id, { content: doc.content, saved: doc.content, external: false });
            toast(`${tab.name} was updated on disk`);
          }
        } catch {
          /* file removed or renamed: keep what we have */
        }
      }, 250),
    );
  };

  // ---------- unsaved changes on quit ----------
  useEffect(() => {
    if (!inTauri) return;
    const w = getCurrentWindow();
    let un: (() => void) | undefined;
    w.onCloseRequested((e) => {
      // New, never-saved documents are kept for next time, so only real files need a warning.
      const dirty = tabsRef.current.filter((t) => t.path && t.content !== t.saved && !t.guide);
      if (!dirty.length) return;
      e.preventDefault();
      setConfirm({
        title: dirty.length === 1 ? `Save changes to ${dirty[0].name}?` : `${dirty.length} documents have unsaved changes`,
        body: "Your changes will be lost if you quit without saving.",
        actions: [{ label: "Quit without saving", kind: "danger", run: () => void w.destroy() }],
      });
    }).then((u) => (un = u));
    return () => un?.();
  }, []);

  // ---------- saving ----------
  const save = useCallback(
    async (tab: Tab | null, as = false) => {
      if (!tab) return;
      try {
        if (tab.path && !as && !tab.guide) {
          if (tab.readonly) return toast("This file is read-only");
          await api.saveDocument(tab.path, tab.content);
          updateTab(tab.id, { saved: tab.content, external: false });
          toast("Saved");
        } else {
          const doc = await api.saveDocumentAs(tab.content, tab.guide ? "Welcome to Markova.md" : tab.name);
          if (!doc) return;
          updateTab(tab.id, { path: doc.path, name: doc.name, saved: doc.content, content: doc.content, guide: false, readonly: false, external: false });
          refreshLibrary();
          toast(`Saved as ${doc.name}`);
        }
      } catch (e) {
        fail(e);
      }
    },
    [toast, fail, updateTab, refreshLibrary],
  );

  const closeTab = useCallback(
    (id: string) => {
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab) return;
      const doClose = () => {
        setTabs((ts) => {
          const i = ts.findIndex((t) => t.id === id);
          const next = ts.filter((t) => t.id !== id);
          setActiveId((cur) => (cur === id ? next[Math.max(0, i - 1)]?.id ?? "home" : cur));
          return next;
        });
        setFind(false);
        setSpeaking(false);
      };
      if (tab.content !== tab.saved && !tab.guide) {
        setConfirm({
          title: `Save changes to ${tab.name}?`,
          body: "Your changes will be lost if you close without saving.",
          actions: [
            { label: "Don't save", kind: "danger", run: doClose },
            { label: "Save", kind: "primary", run: () => save(tab).then(() => tabsRef.current.find((t) => t.id === id && t.content === t.saved) && doClose()) },
          ],
        });
      } else doClose();
    },
    [save],
  );

  const setMode = useCallback(
    (mode: Mode) => {
      if (!active) return;
      // The welcome guide ships with the app and stays as written.
      if (active.guide && mode !== "read") return toast(`The welcome guide can't be edited. Press ${modKey}N to start your own document`);
      updateTab(active.id, { mode });
      if (mode !== "read") setTimeout(() => editorRef.current?.focus(), 30);
    },
    [active, updateTab, toast],
  );

  // ---------- links ----------
  const folderRoot = useMemo(() => {
    if (!active?.path) return null;
    return library.folders.filter((f) => active.path!.startsWith(f)).sort((a, b) => b.length - a.length)[0] ?? null;
  }, [active?.path, library.folders]);

  useEffect(() => {
    setBacklinks([]);
    if (!folderRoot || !active?.path) return;
    let live = true;
    api
      .backlinks(folderRoot, active.path)
      .then((b) => live && setBacklinks(b))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [folderRoot, active?.path, active?.saved]);

  const openExternal = useCallback(
    (url: string) => {
      api
        .openExternal(url)
        .then(() => toast("Opened in your browser"))
        .catch(fail);
    },
    [toast, fail],
  );

  const onLink = useCallback(
    async (href: string) => {
      if (!href) return;
      if (/^(https?|mailto):/i.test(href)) return openExternal(href);
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^[a-z]:[\\/]/i.test(href)) return toast("This kind of link is blocked");
      if (!active?.path) return toast("Save this document first to follow file links");
      try {
        const [file, anchor] = href.split("#");
        const target = await api.resolveLink(active.path, file);
        if (target) openPath(target, undefined, anchor ? decodeURIComponent(anchor) : undefined);
        else toast("Only Markdown files that exist can be opened from links");
      } catch (e) {
        fail(e);
      }
    },
    [active?.path, openExternal, openPath, toast, fail],
  );

  const onWiki = useCallback(
    async (name: string, anchor: string) => {
      if (!active?.path) return toast("Save this document first to follow links");
      try {
        const target = await api.resolveWiki(active.path, name, folderRoot);
        if (target) openPath(target, undefined, anchor || undefined);
        else toast(`No note named “${name}” in this folder`);
      } catch (e) {
        fail(e);
      }
    },
    [active?.path, folderRoot, openPath, toast, fail],
  );

  const onToggleTask = useCallback(
    async (line: number) => {
      if (!active) return;
      const next = toggleTaskAt(active.content, line);
      if (next === null) return;
      if (active.guide) return;
      if (active.readonly) return toast("This file is read-only");
      updateTab(active.id, { content: next });
      // In reading mode a tick is saved straight away, like ticking paper.
      if (active.path && !active.guide && active.content === active.saved) {
        try {
          await api.saveDocument(active.path, next);
          updateTab(active.id, { saved: next });
        } catch (e) {
          fail(e);
        }
      }
    },
    [active, updateTab, toast, fail],
  );

  // Jump to a requested line or anchor once the document is on screen.
  useEffect(() => {
    const p = pendingLine.current;
    if (!p || p.id !== activeId || !parsed) return;
    pendingLine.current = null;
    setTimeout(() => {
      if (p.anchor) readerRef.current?.scrollToId(p.anchor);
      else if (p.line) {
        readerRef.current?.scrollToLine(p.line, true);
        editorRef.current?.scrollToLine(p.line);
      }
    }, 120);
  }, [activeId, parsed]);

  // ---------- exports ----------
  const docTitle = active ? String(parsed?.frontmatter?.title ?? stem(active.name)) : "Markova";

  const exportPdf = useCallback(() => {
    if (!active) return;
    const go = () => {
      const prev = document.title;
      document.title = stem(active.name);
      toast(isMac ? "Choose PDF > Save as PDF in the print dialog" : "Choose Microsoft Print to PDF or Save as PDF");
      setTimeout(() => {
        window.print();
        document.title = prev;
      }, 300);
    };
    if (active.mode === "edit") {
      updateTab(active.id, { mode: "read" });
      setTimeout(go, 400);
    } else go();
  }, [active, toast, updateTab]);

  const exportDocx = useCallback(async () => {
    if (!active || !parsed) return;
    setBusy("Building Word document");
    try {
      const { markdownToDocx } = await import("./lib/exportDocx");
      const { bytes, warnings } = await markdownToDocx(active.content, active.path, parsed.frontmatter);
      setBusy(null);
      const where = await api.exportFile(toBase64(bytes), stem(active.name), "docx");
      if (where) toast(warnings.length ? `Saved ${baseName(where)}, ${warnings.length} item(s) kept as text` : `Saved ${baseName(where)}`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }, [active, parsed, toast, fail]);

  const withReader = useCallback(
    async (fn: (prose: HTMLElement) => Promise<void>) => {
      if (!active) return;
      if (active.mode === "edit") {
        updateTab(active.id, { mode: "read" });
        await new Promise((r) => setTimeout(r, 400));
      }
      const prose = readerRef.current?.prose ?? document.querySelector<HTMLElement>(".reader .prose");
      if (prose) await fn(prose);
    },
    [active, updateTab],
  );

  const exportHtml = useCallback(
    () =>
      withReader(async (prose) => {
        setBusy("Building web page");
        try {
          const { buildHtml } = await import("./lib/exportHtml");
          const html = await buildHtml(prose, docTitle, document.documentElement.dataset.theme ?? "paper");
          setBusy(null);
          const where = await api.exportFile(toBase64(new TextEncoder().encode(html)), stem(active!.name), "html");
          if (where) toast(`Saved ${baseName(where)}`);
        } catch (e) {
          fail(e);
        } finally {
          setBusy(null);
        }
      }),
    [withReader, docTitle, active, toast, fail],
  );

  const copyRichText = useCallback(
    () =>
      withReader(async (prose) => {
        const { copyRich } = await import("./lib/exportHtml");
        const ok = await copyRich(prose, active!.content);
        toast(ok ? "Copied as rich text" : "Copy did not work, try the button in the export menu");
      }),
    [withReader, active, toast],
  );

  // ---------- commands ----------
  const run = useCallback(
    (id: string) => {
      setMenu(null);
      const doc = tabsRef.current.find((t) => t.id === activeId) ?? null;
      switch (id) {
        case "palette":
          return setPalette(true);
        case "open":
          return openDialog();
        case "open-folder":
          return openFolder();
        case "new":
          return newDoc();
        case "home":
          return setActiveId("home");
        case "guide":
          return openGuide();
        case "save":
          return save(doc);
        case "save-as":
          return save(doc, true);
        case "close-tab":
          return doc ? closeTab(doc.id) : undefined;
        case "toggle-edit":
          if (!doc) return;
          return setMode(doc.mode === "read" ? "split" : "read");
        case "mode-read":
          return setMode("read");
        case "mode-edit":
          return setMode("edit");
        case "mode-split":
          return setMode("split");
        case "find":
          return doc && setFind(true);
        case "toggle-outline":
          return setSettings({ outline: !settings.outline });
        case "toggle-focus":
          return doc && setFocusMode((f) => !f);
        case "present":
          return doc && setPresent(true);
        case "read-aloud":
          return doc && setSpeaking((s) => !s);
        case "export-pdf":
          return exportPdf();
        case "export-docx":
          return exportDocx();
        case "export-html":
          return exportHtml();
        case "copy-rich":
          return copyRichText();
        case "history":
          if (!doc?.path) return toast("Version history starts once a document is saved");
          return setHistory(true);
        case "reveal":
          return doc?.path ? api.revealInFolder(doc.path).catch(fail) : undefined;
        case "zoom-in":
          return setSettings({ size: settings.size + 1 });
        case "zoom-out":
          return setSettings({ size: settings.size - 1 });
        case "zoom-reset":
          return setSettings({ size: 19 });
        case "theme-next": {
          const order = THEMES.map((t) => t.id);
          return setSettings({ theme: order[(order.indexOf(settings.theme) + 1) % order.length] });
        }
        case "settings":
          return setAppearance({ right: 16, top: 56 });
        case "shortcuts":
          return setShortcuts(true);
        case "next-tab":
        case "prev-tab": {
          const ids = ["home", ...tabsRef.current.map((t) => t.id)];
          const i = ids.indexOf(activeId);
          const d = id === "next-tab" ? 1 : -1;
          return setActiveId(ids[(i + d + ids.length) % ids.length]);
        }
      }
    },
    [activeId, openDialog, openFolder, newDoc, openGuide, save, closeTab, setMode, settings, setSettings, exportPdf, exportDocx, exportHtml, copyRichText, fail],
  );

  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    let un: (() => void) | undefined;
    onEvent<string>("menu", (id) => runRef.current(id)).then((u) => (un = u));
    return () => un?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (present) return;
      const combo = comboOf(e);
      const id = KEYS[combo];
      if (!id) return;
      // In the macOS app the native menu owns these shortcuts; handling them here too would run them twice.
      if (isMac && inTauri) return;
      e.preventDefault();
      runRef.current(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [present]);

  // Keep the reading position per file.
  const onProgress = useCallback(
    (p: number) => {
      if (!active) return;
      updateTab(active.id, { progress: p });
      if (active.path && inTauri) api.setProgress(active.path, p).catch(() => {});
    },
    [active, updateTab],
  );

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const m = modKey;
    const cmds: [string, string, string?][] = [
      ["open", "Open file...", `${m}O`],
      ["open-folder", "Open folder...", `${m}⇧O`],
      ["new", "New document", `${m}N`],
      ["home", "Go to library", `${m}⇧L`],
      ...(active
        ? ([
            ["save", "Save", `${m}S`],
            ["save-as", "Save as...", `${m}⇧S`],
            ["mode-read", "Read"],
            ["mode-split", "Edit side by side", `${m}E`],
            ["mode-edit", "Edit only"],
            ["find", "Find in document", `${m}F`],
            ["toggle-outline", settings.outline ? "Hide outline" : "Show outline", `${m}\\`],
            ["toggle-focus", focusMode ? "Leave focus mode" : "Focus mode", `${m}⇧F`],
            ["present", "Present as slides", `${m}⇧P`],
            ["read-aloud", speaking ? "Stop reading aloud" : "Read aloud"],
            ["export-pdf", "Export as PDF", `${m}P`],
            ["export-docx", "Export as Word document"],
            ["export-html", "Export as web page"],
            ["copy-rich", "Copy as rich text", `${m}⇧C`],
            ["history", "Version history"],
            ["reveal", isMac ? "Show in Finder" : "Show in Explorer"],
            ["close-tab", "Close tab", `${m}W`],
          ] as [string, string, string?][])
        : []),
      ["theme-next", "Next theme", `${m}⇧T`],
      ["zoom-in", "Larger text", `${m}+`],
      ["zoom-out", "Smaller text", `${m}−`],
      ["settings", "Appearance..."],
      ["shortcuts", "Keyboard shortcuts", `${m}/`],
      ["guide", "Open welcome guide"],
    ];
    const items: PaletteItem[] = cmds.map(([id, label, keys]) => ({ id: "c:" + id, label, keys, group: "Commands", run: () => run(id) }));
    THEMES.forEach((t) => items.push({ id: "th:" + t.id, label: `Theme: ${t.label}`, group: "Commands", run: () => setSettings({ theme: t.id }) }));
    parsed?.headings.forEach((h, i) =>
      items.push({ id: `h:${h.id}:${i}`, label: h.text, hint: "#".repeat(h.depth), group: "Sections", run: () => readerRef.current?.scrollToId(h.id) }),
    );
    library.recents.slice(0, 40).forEach((r) => items.push({ id: "r:" + r.path, label: r.title || r.name, hint: r.name, group: "Recent", run: () => openPath(r.path) }));
    return items;
  }, [active, parsed, library.recents, settings.outline, focusMode, speaking, run, setSettings, openPath]);

  const searchFiles = useCallback(
    async (q: string): Promise<PaletteItem[]> =>
      (await api.searchEverything(q)).map((h, i) => ({
        id: `f:${h.path}:${h.line}:${i}`,
        label: h.snippet || h.name,
        hint: h.line ? `${stem(h.name)} · line ${h.line}` : stem(h.name),
        group: "In your files" as const,
        run: () => openPath(h.path, h.line || undefined),
      })),
    [openPath],
  );

  const openMenu = (kind: "export" | "more") => (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ kind, right: window.innerWidth - r.right, top: r.bottom + 6 });
  };

  const dirty = active ? active.content !== active.saved && !active.guide : false;

  return (
    <div className={`app ${isMac ? "is-mac" : "is-win"} ${present ? "presenting" : ""}`}>
      {activeId === "home" || !active ? (
        <>
          {tabs.length > 0 && <TabStrip tabs={tabs} activeId={activeId} onSelect={setActiveId} onClose={closeTab} floating />}
          <Home
            library={library}
            setLibrary={setLibrary}
            onOpenPath={(p, line) => openPath(p, line)}
            onOpenDialog={openDialog}
            onOpenFolder={openFolder}
            onNew={newDoc}
            onGuide={openGuide}
            onSettings={() => setAppearance({ right: 16, top: 56 })}
            folder={folder}
            setFolder={setFolder}
            toast={toast}
            confirm={setConfirm}
          />
        </>
      ) : (
        <div className="doc">
          <header className="topbar" data-tauri-drag-region>
            <TabStrip tabs={tabs} activeId={activeId} onSelect={setActiveId} onClose={closeTab} />
            <div className="topbar-tools">
              <div className="seg" role="group" aria-label="Mode">
                <button type="button" className={active.mode === "read" ? "is-on" : ""} onClick={() => setMode("read")} title="Read">
                  <Eye size={16} strokeWidth={1.5} />
                </button>
                <button type="button" className={active.mode === "split" ? "is-on" : ""} onClick={() => setMode("split")} title={active.guide ? "The welcome guide can't be edited" : `Edit side by side (${modKey}E)`} disabled={active.guide}>
                  <Columns2 size={16} strokeWidth={1.5} />
                </button>
                <button type="button" className={active.mode === "edit" ? "is-on" : ""} onClick={() => setMode("edit")} title={active.guide ? "The welcome guide can't be edited" : "Edit"} disabled={active.guide}>
                  <PenLine size={16} strokeWidth={1.5} />
                </button>
              </div>
              <button type="button" className={`icon-btn ${settings.outline ? "is-on" : ""}`} onClick={() => run("toggle-outline")} title={`Outline (${modKey}\\)`} aria-pressed={settings.outline}>
                <AlignLeft size={16} strokeWidth={1.5} />
              </button>
              <button type="button" className={`icon-btn ${focusMode ? "is-on" : ""}`} onClick={() => run("toggle-focus")} title={`Focus mode (${modKey}⇧F)`} aria-pressed={focusMode}>
                <Focus size={16} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setAppearance({ right: window.innerWidth - r.right, top: r.bottom + 6 });
                }}
                title="Appearance"
              >
                <Type size={16} strokeWidth={1.5} />
              </button>
              <button type="button" className="btn btn-sm" onClick={openMenu("export")}>
                <Download size={16} strokeWidth={1.5} />
                Export
              </button>
              <button type="button" className="icon-btn" onClick={openMenu("more")} title="More">
                <MoreHorizontal size={16} strokeWidth={1.5} />
              </button>
            </div>
          </header>

          {active.external && (
            <div className="banner">
              <span>This file was changed by another app while you were editing it</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const doc = await api.reloadDocument(active.path!);
                  updateTab(active.id, { content: doc.content, saved: doc.content, external: false });
                }}
              >
                Load their version
              </button>
              <button type="button" className="btn btn-sm" onClick={() => updateTab(active.id, { external: false })}>
                Keep mine
              </button>
            </div>
          )}

          {find && <FindBar root={readerRef.current?.prose ?? null} scroller={readerRef.current?.scroller ?? null} onClose={() => setFind(false)} />}

          <div className={`workspace mode-${active.mode}`}>
            {active.mode !== "read" && (
              <div className="edit-pane">
                <div className="edit-tools">
                  <button type="button" className="icon-btn" onClick={() => editorRef.current?.wrap("**")} title="Bold">
                    <Bold size={16} strokeWidth={1.5} />
                  </button>
                  <button type="button" className="icon-btn" onClick={() => editorRef.current?.wrap("*")} title="Italic">
                    <Italic size={16} strokeWidth={1.5} />
                  </button>
                  <button type="button" className="icon-btn" onClick={() => editorRef.current?.wrap("`")} title="Code">
                    <Code size={16} strokeWidth={1.5} />
                  </button>
                  <button type="button" className="icon-btn" onClick={() => editorRef.current?.wrap("[", "](https://)")} title="Link">
                    <Link2 size={16} strokeWidth={1.5} />
                  </button>
                  <span className="edit-status">
                    {active.readonly ? (
                      <>
                        <Lock size={12} strokeWidth={1.5} /> Read-only
                      </>
                    ) : dirty ? (
                      `Unsaved · ${modKey}S to save`
                    ) : active.path ? (
                      "Saved"
                    ) : (
                      "Not saved yet"
                    )}
                  </span>
                </div>
                <Editor
                  key={active.id}
                  ref={editorRef}
                  value={active.content}
                  readOnly={active.readonly}
                  onChange={(v) => updateTab(active.id, { content: v })}
                  onScrollLine={active.mode === "split" ? (l) => readerRef.current?.scrollToLine(l) : undefined}
                />
              </div>
            )}
            {active.mode !== "edit" && parsed && (
              <Reader
                key={active.id}
                ref={readerRef}
                parsed={parsed}
                docPath={active.path}
                title={docTitle}
                settings={settings}
                focusMode={focusMode}
                showOutline={settings.outline && active.mode === "read"}
                compact={active.mode === "split"}
                initialProgress={active.progress}
                onProgress={active.mode === "read" ? onProgress : undefined}
                onToggleTask={active.guide || active.readonly ? undefined : onToggleTask}
                onLink={onLink}
                onWiki={onWiki}
                onExternal={openExternal}
                onImage={(src, alt) => setLightbox({ src, alt })}
                onHoverLink={setHoverLink}
                toast={toast}
                footer={
                  backlinks.length > 0 ? (
                    <section className="backlinks">
                      <h2>Linked from</h2>
                      {backlinks.map((b) => (
                        <button type="button" key={b.path} className="hit" onClick={() => openPath(b.path, b.line)}>
                          <span className="hit-name">{stem(b.name)}</span>
                          <span className="hit-snippet">{b.snippet}</span>
                        </button>
                      ))}
                    </section>
                  ) : null
                }
              />
            )}
          </div>
          {speaking && <ReadAloud root={readerRef.current?.prose ?? null} scroller={readerRef.current?.scroller ?? null} onClose={() => setSpeaking(false)} />}
        </div>
      )}

      {hoverLink && <div className="linkpeek">{hoverLink}</div>}

      {menu && (
        <div className="overlay clear" onPointerDown={() => setMenu(null)}>
          <div className="menu" style={{ right: menu.right, top: menu.top }} onPointerDown={(e) => e.stopPropagation()} role="menu">
            {menu.kind === "export" ? (
              <>
                <button type="button" role="menuitem" onClick={() => run("export-pdf")}>
                  <Printer size={16} strokeWidth={1.5} /> PDF <kbd>{modKey}P</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => run("export-docx")}>
                  <FileDown size={16} strokeWidth={1.5} /> Word document
                </button>
                <button type="button" role="menuitem" onClick={() => run("export-html")}>
                  <Globe size={16} strokeWidth={1.5} /> Web page
                </button>
                <div className="menu-sep" />
                <button type="button" role="menuitem" onClick={() => run("copy-rich")}>
                  <Copy size={16} strokeWidth={1.5} /> Copy as rich text
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    navigator.clipboard?.writeText(active?.content ?? "").then(() => toast("Markdown copied"));
                    setMenu(null);
                  }}
                >
                  <FileText size={16} strokeWidth={1.5} /> Copy Markdown
                </button>
              </>
            ) : (
              <>
                <button type="button" role="menuitem" onClick={() => run("find")}>
                  <Search size={16} strokeWidth={1.5} /> Find <kbd>{modKey}F</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => run("present")}>
                  <Presentation size={16} strokeWidth={1.5} /> Present <kbd>{modKey}⇧P</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => run("read-aloud")}>
                  <Volume2 size={16} strokeWidth={1.5} /> {speaking ? "Stop reading" : "Read aloud"}
                </button>
                <div className="menu-sep" />
                {active?.path && (
                  <button type="button" role="menuitem" onClick={() => run("history")}>
                    <HistoryIcon size={16} strokeWidth={1.5} /> Version history
                  </button>
                )}
                {active?.path && (
                  <button type="button" role="menuitem" onClick={() => run("reveal")}>
                    <FolderOpen size={16} strokeWidth={1.5} /> {isMac ? "Show in Finder" : "Show in Explorer"}
                  </button>
                )}
                <button type="button" role="menuitem" onClick={() => run("save-as")}>
                  <FileDown size={16} strokeWidth={1.5} /> Save as... <kbd>{modKey}⇧S</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => run("palette")}>
                  <BookOpen size={16} strokeWidth={1.5} /> All commands <kbd>{modKey}K</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => run("shortcuts")}>
                  <Keyboard size={16} strokeWidth={1.5} /> Keyboard shortcuts
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {history && active?.path && (
        <VersionHistory
          path={active.path}
          name={active.name}
          current={active.content}
          dirty={active.content !== active.saved}
          onClose={() => setHistory(false)}
          onRestore={async (content, savedAt) => {
            try {
              // Saving keeps the current text as a version too, so a restore can itself be undone.
              await api.saveDocument(active.path!, content);
              updateTab(active.id, { content, saved: content, external: false });
              setHistory(false);
              toast(`Restored the version from ${new Date(savedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. The text it replaced is in history too`);
            } catch (e) {
              fail(e);
            }
          }}
        />
      )}
      {present && parsed && active && <Present hast={parsed.hast} docPath={active.path} onClose={() => setPresent(false)} />}
      {palette && <Palette items={paletteItems} onClose={() => setPalette(false)} searchFiles={inTauri ? searchFiles : undefined} />}
      {appearance && <Appearance anchor={appearance} onClose={() => setAppearance(null)} />}
      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(null)} />}
      {lightbox && <Lightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
      {shortcuts && <Shortcuts onClose={() => setShortcuts(false)} />}
      {dragOver && (
        <div className="dropzone" aria-hidden>
          <div className="dropzone-card">Drop Markdown files to open them</div>
        </div>
      )}
      {busy && <div className="busy">{busy}...</div>}
      <Toasts items={toasts} />
    </div>
  );
}

function TabStrip({ tabs, activeId, onSelect, onClose, floating }: { tabs: Tab[]; activeId: string; onSelect: (id: string) => void; onClose: (id: string) => void; floating?: boolean }) {
  if (floating) {
    return (
      <div className="floating-tabs">
        {tabs.map((t) => (
          <button type="button" key={t.id} className="ftab" onClick={() => onSelect(t.id)} title={t.path ?? t.name}>
            <FileText size={14} strokeWidth={1.5} aria-hidden />
            <span>{stem(t.name)}</span>
            {t.content !== t.saved && !t.guide && <span className="dirty-dot" aria-label="Unsaved" />}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="tabs" data-tauri-drag-region role="tablist">
      <button type="button" className={`tab tab-home ${activeId === "home" ? "is-on" : ""}`} onClick={() => onSelect("home")} title="Library" aria-label="Library">
        <BookOpen size={16} strokeWidth={1.5} />
      </button>
      {tabs.map((t) => (
        <div key={t.id} className={`tab ${t.id === activeId ? "is-on" : ""}`} role="tab" aria-selected={t.id === activeId} title={t.path ?? t.name}>
          <button
            type="button"
            className="tab-label"
            onClick={() => onSelect(t.id)}
            onAuxClick={(e) => {
              if (e.button === 1) onClose(t.id);
            }}
          >
            {t.readonly && <Lock size={12} strokeWidth={1.5} aria-label="Read-only" />}
            <span>{stem(t.name)}</span>
          </button>
          {t.content !== t.saved && !t.guide ? (
            <button type="button" className="tab-x dirty" onClick={() => onClose(t.id)} aria-label={`Close ${t.name}`}>
              <span className="dirty-dot" />
              <X size={14} strokeWidth={1.5} className="x" />
            </button>
          ) : (
            <button type="button" className="tab-x" onClick={() => onClose(t.id)} aria-label={`Close ${t.name}`}>
              <X size={14} strokeWidth={1.5} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** Sample data for the browser design preview only. Never used in the app. */
function sampleLibrary(): Library {
  const now = Date.now();
  const r = (path: string, title: string, preview: string, hoursAgo: number, words: number, progress = 0, pinned = false) => ({
    path,
    name: baseName(path),
    title,
    preview,
    openedAt: now - hoursAgo * 3600_000,
    words,
    progress,
    pinned,
  });
  return {
    bin: [
      { kind: "recent", path: "/Users/sam/Notes/old-draft.md", removedAt: now - 26 * 3600_000, recent: r("/Users/sam/Notes/old-draft.md", "Old draft", "First pass at the intro, before the rewrite.", 80, 420) },
      { kind: "folder", path: "/Users/sam/Archive", removedAt: now - 5 * 24 * 3600_000 },
    ],
    folders: ["/Users/sam/Notes", "/Users/sam/Projects/atlas/docs"],
    recents: [
      r("/Users/sam/Notes/reading-list.md", "Reading list, winter", "Books to finish before March, with a note on why each one made the list and where I found it.", 2, 1240, 0.42, true),
      r("/Users/sam/Projects/atlas/docs/architecture.md", "Atlas architecture", "How requests move from the edge to the tile renderer, and where caching happens at each step.", 0.3, 4820, 0.18),
      r("/Users/sam/Projects/atlas/README.md", "Atlas", "A small map tile server written in Rust. Serves vector tiles from a single SQLite file.", 5, 960),
      r("/Users/sam/Notes/trip-lisbon.md", "Lisbon, four days", "Tram 28 early, before the crowds. Pastéis at Manteigaria, not Belém. Sunset from the Graça viewpoint.", 30, 2210, 0.77),
      r("/Users/sam/Notes/meeting-2026-12-14.md", "Planning, 14 December", "Decided to ship the export work before the editor. Owners and dates are in the table below.", 52, 640),
      r("/Users/sam/Notes/recipes/sourdough.md", "Sourdough, the slow way", "Levain at 9pm, mix at 9am. The dough is ready when it jiggles like set custard.", 120, 1810, 0, true),
    ],
  };
}
