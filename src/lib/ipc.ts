/** Typed wrappers around the Rust commands. All file access goes through here. */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type Doc = {
  path: string;
  name: string;
  dir: string;
  content: string;
  modified: number;
  size: number;
  readonly: boolean;
};

export type Recent = {
  path: string;
  name: string;
  openedAt: number;
  pinned: boolean;
  preview: string;
  title: string;
  words: number;
  progress: number;
};

export type Binned = { kind: "recent" | "folder"; path: string; recent?: Recent; removedAt: number };

export type Library = { recents: Recent[]; folders: string[]; bin: Binned[] };

/** Days an item stays in the bin. Matches BIN_DAYS in src-tauri/src/store.rs. */
export const BIN_DAYS = 7;

export type TreeNode = { name: string; path: string; isDir: boolean; children?: TreeNode[] };

export type SearchHit = { path: string; name: string; line: number; snippet: string };

/** Matches PERMISSION_MARKER in src-tauri/src/docs.rs. */
export const PERMISSION_MARKER = "PERMISSION_DENIED:";
export const isPermissionError = (e: unknown) => String(e).startsWith(PERMISSION_MARKER);

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type Version = { id: string; savedAt: number; size: number };

/** A highlight, anchored by its text and a little context on either side. */
export type Annotation = {
  id: string;
  quote: string;
  prefix: string;
  suffix: string;
  note: string;
  createdAt: number;
};

export const api = {
  takePendingOpens: () => invoke<string[]>("take_pending_opens"),
  library: () => invoke<Library>("library"),
  pickDocuments: (startDir?: string) => invoke<string[]>("pick_documents", { startDir: startDir ?? null }),
  resetFolderPermissions: () => invoke<void>("reset_folder_permissions"),
  openPrivacySettings: () => invoke<void>("open_privacy_settings"),
  pickFolder: () => invoke<string | null>("pick_folder"),
  openDocument: (path: string) => invoke<Doc>("open_document", { path }),
  reloadDocument: (path: string) => invoke<Doc>("reload_document", { path }),
  saveDocument: (path: string, content: string) => invoke<number>("save_document", { path, content }),
  saveDocumentAs: (content: string, suggested: string) => invoke<Doc | null>("save_document_as", { content, suggested }),
  exportFile: (dataBase64: string, suggested: string, kind: "docx" | "html" | "md") =>
    invoke<string | null>("export_file", { dataBase64, suggested, kind }),
  loadImage: (docPath: string, src: string) => invoke<string>("load_image", { docPath, src }),
  resolveLink: (docPath: string, href: string) => invoke<string | null>("resolve_link", { docPath, href }),
  resolveWiki: (docPath: string, name: string, root: string | null) =>
    invoke<string | null>("resolve_wiki", { docPath, name, root }),
  folderTree: (path: string) => invoke<TreeNode>("folder_tree", { path }),
  searchFolder: (path: string, query: string) => invoke<SearchHit[]>("search_folder", { path, query }),
  backlinks: (folder: string, docPath: string) => invoke<SearchHit[]>("backlinks", { folder, docPath }),
  setPinned: (path: string, pinned: boolean) => invoke<Library>("set_pinned", { path, pinned }),
  setProgress: (path: string, progress: number) => invoke<void>("set_progress", { path, progress }),
  forgetRecent: (path: string) => invoke<Library>("forget_recent", { path }),
  clearRecents: () => invoke<Library>("clear_recents"),
  forgetFolder: (path: string) => invoke<Library>("forget_folder", { path }),
  restoreFromBin: (kind: string, path: string) => invoke<Library>("restore_from_bin", { kind, path }),
  purgeFromBin: (kind: string, path: string) => invoke<Library>("purge_from_bin", { kind, path }),
  emptyBin: () => invoke<Library>("empty_bin"),
  openExternal: (url: string) => invoke<void>("open_external", { url }),
  revealInFolder: (path: string) => invoke<void>("reveal_in_folder", { path }),
  watchFiles: (paths: string[]) => invoke<void>("watch_files", { paths }),
  listVersions: (path: string) => invoke<Version[]>("list_versions", { path }),
  readVersion: (path: string, id: string) => invoke<string>("read_version", { path, id }),
  clearVersions: (path: string) => invoke<void>("clear_versions", { path }),
  searchEverything: (query: string) => invoke<SearchHit[]>("search_everything", { query }),
  getAnnotations: (path: string) => invoke<Annotation[]>("get_annotations", { path }),
  setAnnotations: (path: string, items: Annotation[]) => invoke<void>("set_annotations", { path, items }),
};

export function onEvent<T>(name: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  if (!inTauri) return Promise.resolve(() => {});
  return listen<T>(name, (e) => cb(e.payload));
}

/** Base64-encode bytes without blowing the call stack on large files. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? "⌘" : "Ctrl";
