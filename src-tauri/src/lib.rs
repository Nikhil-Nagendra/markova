//! Markova: a local Markdown reader.
//!
//! Privacy model: the app has no networking code. The web view runs under a
//! strict Content Security Policy that blocks every outside connection, and all
//! disk access goes through the commands below, which check `access::Grants`.

mod access;
mod docs;
mod history;
mod menu;
mod store;

use access::Grants;
use base64::Engine;
use docs::Document;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use history::History;
use store::{Data, Recent, Store};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const DOC_FILTER: &[&str] = &["md", "markdown", "mdown", "mkd", "mkdn", "mdwn", "mdx", "txt"];

struct Pending {
    paths: Mutex<Vec<String>>,
    ready: Mutex<bool>,
}

struct Watch {
    watcher: Mutex<Option<RecommendedWatcher>>,
    files: Mutex<HashSet<PathBuf>>,
    dirs: Mutex<HashSet<PathBuf>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn record_recent(store: &Store, doc: &Document) {
    let stem = Path::new(&doc.name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| doc.name.clone());
    let (title, preview, words) = docs::summarize(&doc.content, &stem);
    store.touch(Recent {
        path: doc.path.clone(),
        name: doc.name.clone(),
        opened_at: now_ms(),
        pinned: false,
        preview,
        title,
        words,
        progress: 0.0,
    });
}

/// Paths arriving from the OS (Open With, double click, drag onto the Dock icon,
/// command line). Only Markdown files are accepted and each is granted.
fn accept_external_paths(app: &AppHandle, raw: Vec<PathBuf>) {
    let grants = app.state::<Grants>();
    let accepted: Vec<String> = raw
        .iter()
        .filter_map(|p| grants.grant_file(p))
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    if accepted.is_empty() {
        return;
    }
    let pending = app.state::<Pending>();
    let ready = *pending.ready.lock().unwrap();
    if ready {
        let _ = app.emit("open-paths", accepted);
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    } else {
        pending.paths.lock().unwrap().extend(accepted);
    }
}

// ---------- Commands ----------

#[tauri::command]
fn take_pending_opens(pending: State<Pending>) -> Vec<String> {
    *pending.ready.lock().unwrap() = true;
    std::mem::take(&mut *pending.paths.lock().unwrap())
}

#[tauri::command]
fn library(store: State<Store>) -> Data {
    store.snapshot()
}

#[tauri::command]
async fn pick_documents(app: AppHandle, start_dir: Option<String>) -> Result<Vec<String>, String> {
    let mut dialog = app.dialog().file().set_title("Open Markdown").add_filter("Markdown", DOC_FILTER);
    if let Some(dir) = start_dir.as_deref().map(Path::new).filter(|d| d.is_dir()) {
        dialog = dialog.set_directory(dir);
    }
    let picked = dialog.blocking_pick_files();
    let grants = app.state::<Grants>();
    Ok(picked
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .filter_map(|p| grants.grant_file(&p))
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app.dialog().file().set_title("Open folder").blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let grants = app.state::<Grants>();
    let c = grants.grant_dir(&path).ok_or("Folder not found")?;
    let s = c.to_string_lossy().into_owned();
    app.state::<Store>().add_folder(&s);
    Ok(Some(s))
}

#[tauri::command]
fn open_document(path: String, grants: State<Grants>, store: State<Store>) -> Result<Document, String> {
    let c = grants.check_doc(Path::new(&path))?;
    let doc = docs::read_doc(&c)?;
    record_recent(&store, &doc);
    Ok(doc)
}

/// Re-read without touching recents, used for live reload.
#[tauri::command]
fn reload_document(path: String, grants: State<Grants>) -> Result<Document, String> {
    let c = grants.check_doc(Path::new(&path))?;
    docs::read_doc(&c)
}

#[tauri::command]
fn save_document(path: String, content: String, grants: State<Grants>, store: State<Store>, history: State<History>) -> Result<u64, String> {
    let c = grants.check_writable_doc(Path::new(&path))?;
    keep_version(&history, &c, &content);
    let m = docs::write_doc(&c, &content)?;
    if let Ok(doc) = docs::read_doc(&c) {
        record_recent(&store, &doc);
    }
    Ok(m)
}

#[tauri::command]
async fn save_document_as(app: AppHandle, content: String, suggested: String) -> Result<Option<Document>, String> {
    let name = sanitize_file_name(&suggested, "md");
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Save Markdown")
        .set_file_name(&name)
        .add_filter("Markdown", &["md", "markdown"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let mut path = picked.into_path().map_err(|e| e.to_string())?;
    if !access::is_doc_path(&path) {
        path.set_extension("md");
    }
    let grants = app.state::<Grants>();
    let target = grants.grant_new_file(&path).ok_or("Not a Markdown file name")?;
    keep_version(&app.state::<History>(), &target, &content);
    docs::write_doc(&target, &content)?;
    let c = grants.grant_file(&target).ok_or("Saved file not found")?;
    let doc = docs::read_doc(&c)?;
    record_recent(&app.state::<Store>(), &doc);
    Ok(Some(doc))
}

/// Before overwriting a file, keep what was there (when it differs from the new content).
fn keep_version(history: &History, path: &Path, new_content: &str) {
    if let Ok(old) = std::fs::read_to_string(path) {
        if old != new_content {
            history.snapshot(path, &old, history::now_ms());
        }
    }
}

#[tauri::command]
fn list_versions(path: String, grants: State<Grants>, history: State<History>) -> Result<Vec<history::Version>, String> {
    let c = grants.check_doc(Path::new(&path))?;
    Ok(history.list(&c))
}

#[tauri::command]
fn read_version(path: String, id: String, grants: State<Grants>, history: State<History>) -> Result<String, String> {
    let c = grants.check_doc(Path::new(&path))?;
    history.read(&c, &id)
}

#[tauri::command]
fn clear_versions(path: String, grants: State<Grants>, history: State<History>) -> Result<(), String> {
    let c = grants.check_doc(Path::new(&path))?;
    history.clear(&c);
    Ok(())
}

/// Search every document Markova knows about: recent files and all opened folders.
#[tauri::command]
async fn search_everything(query: String, app: AppHandle) -> Result<Vec<docs::SearchHit>, String> {
    let grants = app.state::<Grants>();
    let data = app.state::<Store>().snapshot();
    let mut seen = HashSet::new();
    let mut files = vec![];
    for r in &data.recents {
        if let Ok(c) = grants.check_doc(Path::new(&r.path)) {
            if seen.insert(c.clone()) {
                files.push(c);
            }
        }
    }
    for f in &data.folders {
        if let Ok(dir) = grants.check_dir(Path::new(f)) {
            let mut list = vec![];
            docs::collect_files(&docs::list_tree(&dir), &mut list);
            for p in list {
                if seen.insert(p.clone()) {
                    files.push(p);
                }
            }
        }
    }
    Ok(docs::search_files(files, &query, 200))
}

/// Highlights and notes, stored per document in the app-data folder (never in your files).
#[tauri::command]
fn get_annotations(path: String, grants: State<Grants>, notes: State<Annotations>) -> Result<serde_json::Value, String> {
    let c = grants.check_doc(Path::new(&path))?;
    Ok(notes.get(&c))
}

#[tauri::command]
fn set_annotations(path: String, items: serde_json::Value, grants: State<Grants>, notes: State<Annotations>) -> Result<(), String> {
    let c = grants.check_doc(Path::new(&path))?;
    if !items.is_array() {
        return Err("Invalid annotations".into());
    }
    if items.to_string().len() > 2 * 1024 * 1024 {
        return Err("Too many annotations for one document".into());
    }
    notes.set(&c, items);
    Ok(())
}

struct Annotations {
    file: PathBuf,
    data: Mutex<serde_json::Map<String, serde_json::Value>>,
}

impl Annotations {
    fn load(dir: &Path) -> Self {
        let file = dir.join("annotations.json");
        let data = std::fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&s).ok())
            .unwrap_or_default();
        Annotations { file, data: Mutex::new(data) }
    }
    fn get(&self, path: &Path) -> serde_json::Value {
        let key = path.to_string_lossy();
        self.data.lock().ok().and_then(|d| d.get(key.as_ref()).cloned()).unwrap_or(serde_json::Value::Array(vec![]))
    }
    fn set(&self, path: &Path, items: serde_json::Value) {
        let Ok(mut d) = self.data.lock() else { return };
        let key = path.to_string_lossy().into_owned();
        if items.as_array().map(|a| a.is_empty()).unwrap_or(true) {
            d.remove(&key);
        } else {
            d.insert(key, items);
        }
        if let Ok(json) = serde_json::to_string(&*d) {
            let tmp = self.file.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &self.file);
            }
        }
    }
}

fn sanitize_file_name(name: &str, ext: &str) -> String {
    let base: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '-' } else { c })
        .collect();
    let base = base.trim().trim_matches('.');
    let base = if base.is_empty() { "Untitled" } else { base };
    let stem = Path::new(base).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| base.to_string());
    format!("{stem}.{ext}")
}

/// Write an export (Word, HTML) to a place the user picks in a native save dialog.
/// The front end cannot choose the path itself.
#[tauri::command]
async fn export_file(app: AppHandle, data_base64: String, suggested: String, kind: String) -> Result<Option<String>, String> {
    let (label, ext): (&str, &str) = match kind.as_str() {
        "docx" => ("Word document", "docx"),
        "html" => ("Web page", "html"),
        "md" => ("Markdown", "md"),
        _ => return Err("Unknown export type".into()),
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|_| "Invalid export data")?;
    let Some(picked) = app
        .dialog()
        .file()
        .set_title(format!("Export {label}"))
        .set_file_name(sanitize_file_name(&suggested, ext))
        .add_filter(label, &[ext])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let mut path = picked.into_path().map_err(|e| e.to_string())?;
    if path.extension().and_then(|e| e.to_str()).map(|e| !e.eq_ignore_ascii_case(ext)).unwrap_or(true) {
        path.set_extension(ext);
    }
    std::fs::write(&path, bytes).map_err(|e| format!("Could not write file: {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
fn load_image(doc_path: String, src: String, grants: State<Grants>) -> Result<String, String> {
    let doc = grants.check_doc(Path::new(&doc_path))?;
    docs::image_data_url(&doc, &src)
}

/// Follow a link from an open document to another local Markdown file.
#[tauri::command]
fn resolve_link(doc_path: String, href: String, grants: State<Grants>) -> Result<Option<String>, String> {
    let doc = grants.check_doc(Path::new(&doc_path))?;
    let Some(target) = docs::resolve_relative(&doc, &href) else { return Ok(None) };
    // The user clicked a link inside a document they opened: grant that file only.
    Ok(grants.grant_file(&target).map(|p| p.to_string_lossy().into_owned()))
}

/// Resolve a [[wiki link]] to a file in the same folder tree as the document.
#[tauri::command]
fn resolve_wiki(doc_path: String, name: String, root: Option<String>, grants: State<Grants>) -> Result<Option<String>, String> {
    let doc = grants.check_doc(Path::new(&doc_path))?;
    let wanted = name.trim().to_lowercase();
    if wanted.is_empty() || wanted.contains("..") {
        return Ok(None);
    }
    let base = match root.as_deref().map(|r| grants.check_dir(Path::new(r))) {
        Some(Ok(r)) => r,
        _ => doc.parent().map(Path::to_path_buf).ok_or("No folder")?,
    };
    let tree = docs::list_tree(&base);
    let mut files = vec![];
    docs::collect_files(&tree, &mut files);
    let hit = files.into_iter().find(|f| {
        let stem = f.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
        stem == wanted || wanted.ends_with(&format!("/{stem}"))
    });
    Ok(hit.and_then(|p| grants.grant_file(&p)).map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
fn folder_tree(path: String, grants: State<Grants>) -> Result<docs::TreeNode, String> {
    let c = grants.check_dir(Path::new(&path))?;
    Ok(docs::list_tree(&c))
}

#[tauri::command]
fn search_folder(path: String, query: String, grants: State<Grants>) -> Result<Vec<docs::SearchHit>, String> {
    let c = grants.check_dir(Path::new(&path))?;
    Ok(docs::search_folder(&c, &query, 300))
}

#[tauri::command]
fn backlinks(folder: String, doc_path: String, grants: State<Grants>) -> Result<Vec<docs::SearchHit>, String> {
    let dir = grants.check_dir(Path::new(&folder))?;
    let doc = grants.check_doc(Path::new(&doc_path))?;
    Ok(docs::backlinks(&dir, &doc))
}

#[tauri::command]
fn set_pinned(path: String, pinned: bool, store: State<Store>) -> Data {
    store.set_pinned(&path, pinned)
}

#[tauri::command]
fn set_progress(path: String, progress: f64, store: State<Store>) {
    store.set_progress(&path, progress)
}

#[tauri::command]
fn forget_recent(path: String, store: State<Store>) -> Data {
    store.remove(&path)
}

#[tauri::command]
fn clear_recents(store: State<Store>) -> Data {
    store.clear()
}

#[tauri::command]
fn forget_folder(path: String, store: State<Store>) -> Data {
    store.remove_folder(&path)
}

#[tauri::command]
fn restore_from_bin(kind: String, path: String, store: State<Store>) -> Data {
    store.restore(&kind, &path)
}

#[tauri::command]
fn purge_from_bin(kind: String, path: String, store: State<Store>) -> Data {
    store.purge(&kind, &path)
}

#[tauri::command]
fn empty_bin(store: State<Store>) -> Data {
    store.empty_bin()
}

/// Open a web link in the user's browser. Only http, https and mailto are allowed.
#[tauri::command]
fn open_external(url: String, app: AppHandle) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|_| "Invalid link")?;
    match parsed.scheme() {
        "http" | "https" | "mailto" => app.opener().open_url(parsed.as_str(), None::<&str>).map_err(|e| e.to_string()),
        _ => Err("This kind of link is blocked".into()),
    }
}

/// macOS remembers a "Don't Allow" answer for protected folders and never asks again.
/// This clears Markova's own answers (only Markova's) so the next read shows the prompt again.
#[tauri::command]
fn reset_folder_permissions(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let id = app.config().identifier.clone();
        let status = std::process::Command::new("/usr/bin/tccutil")
            .args(["reset", "All", &id])
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("macOS did not reset the permission".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Not needed on this system".into())
    }
}

/// Open the system's privacy settings page for files and folders.
#[tauri::command]
fn open_privacy_settings(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let url = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";
    #[cfg(windows)]
    let url = "ms-settings:privacy-broadfilesystemaccess";
    #[cfg(any(target_os = "macos", windows))]
    {
        app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app;
        Err("Not available on this system".into())
    }
}

#[tauri::command]
fn reveal_in_folder(path: String, grants: State<Grants>, app: AppHandle) -> Result<(), String> {
    let p = Path::new(&path);
    let c = grants.check_doc(p).or_else(|_| grants.check_dir(p))?;
    app.opener().reveal_item_in_dir(c).map_err(|e| e.to_string())
}

#[tauri::command]
fn watch_files(paths: Vec<String>, grants: State<Grants>, watch: State<Watch>) -> Result<(), String> {
    let wanted: HashSet<PathBuf> = paths.iter().filter_map(|p| grants.check_doc(Path::new(p)).ok()).collect();
    let wanted_dirs: HashSet<PathBuf> = wanted.iter().filter_map(|p| p.parent().map(Path::to_path_buf)).collect();
    let mut guard = watch.watcher.lock().map_err(|_| "watcher busy")?;
    let Some(w) = guard.as_mut() else { return Ok(()) };
    let mut dirs = watch.dirs.lock().map_err(|_| "watcher busy")?;
    for d in dirs.difference(&wanted_dirs) {
        let _ = w.unwatch(d);
    }
    for d in wanted_dirs.difference(&dirs) {
        // Watch the folder, not the file: many editors save by replacing the file.
        let _ = w.watch(d, RecursiveMode::NonRecursive);
    }
    *dirs = wanted_dirs;
    *watch.files.lock().map_err(|_| "watcher busy")? = wanted;
    Ok(())
}

#[derive(Serialize, Clone)]
struct Changed {
    path: String,
}

fn make_watcher(app: AppHandle) -> Option<RecommendedWatcher> {
    notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if !(ev.kind.is_modify() || ev.kind.is_create()) {
            return;
        }
        let watch = app.state::<Watch>();
        let files = match watch.files.lock() {
            Ok(f) => f.clone(),
            Err(_) => return,
        };
        for p in ev.paths {
            let c = access::canonical(&p).unwrap_or(p);
            if files.contains(&c) {
                let _ = app.emit("file-changed", Changed { path: c.to_string_lossy().into_owned() });
            }
        }
    })
    .ok()
}

/// URLs that belong to the app's own bundled front end (or the local dev server).
fn is_app_url(url: &url::Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some("localhost") => cfg!(debug_assertions) && url.port() == Some(1420),
            _ => false,
        },
        _ => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        // A second launch (for example "Open With" on Windows) hands its files to the running app.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let paths = argv.iter().skip(1).map(PathBuf::from).collect();
            accept_external_paths(app, paths);
        }));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Grants::default())
        .manage(Pending { paths: Mutex::new(vec![]), ready: Mutex::new(false) })
        .setup(|app| {
            let dir = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("markova"));
            // Markova used to be called Paperlight: carry over its library once.
            let new_file = dir.join("library.json");
            if !new_file.exists() {
                if let Some(old) = dir.parent().map(|p| p.join("app.paperlight.reader").join("library.json")) {
                    if old.is_file() {
                        let _ = std::fs::create_dir_all(&dir);
                        let _ = std::fs::copy(&old, &new_file);
                    }
                }
            }
            let store = Store::load(&dir);
            app.manage(History::new(&dir));
            app.manage(Annotations::load(&dir));
            // Files and folders from earlier sessions stay openable.
            {
                let grants = app.state::<Grants>();
                let data = store.snapshot();
                for r in &data.recents {
                    grants.grant_file(Path::new(&r.path));
                }
                for f in &data.folders {
                    grants.grant_dir(Path::new(f));
                }
                // Items in the bin can be restored, so they stay openable until they expire.
                for b in &data.bin {
                    if b.kind == "folder" {
                        grants.grant_dir(Path::new(&b.path));
                    } else {
                        grants.grant_file(Path::new(&b.path));
                    }
                }
            }
            app.manage(store);

            // The window is created here so navigation can be locked to the app itself.
            // Links in documents are opened by the front end through `open_external`;
            // anything that still tries to move the web view elsewhere is refused.
            let config = app.config().app.windows.first().cloned().ok_or("missing window config")?;
            tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
                .on_navigation(is_app_url)
                .build()?;
            app.manage(Watch {
                watcher: Mutex::new(make_watcher(app.handle().clone())),
                files: Mutex::new(HashSet::new()),
                dirs: Mutex::new(HashSet::new()),
            });

            #[cfg(target_os = "macos")]
            {
                let m = menu::build(app.handle())?;
                app.set_menu(m)?;
            }
            app.on_menu_event(|app, event| {
                let _ = app.emit("menu", event.id().0.clone());
            });

            // Windows and Linux pass files on the command line.
            let args: Vec<PathBuf> = std::env::args().skip(1).filter(|a| !a.starts_with('-')).map(PathBuf::from).collect();
            if !args.is_empty() {
                accept_external_paths(app.handle(), args);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                accept_external_paths(window.app_handle(), paths.clone());
            }
        })
        .invoke_handler(tauri::generate_handler![
            take_pending_opens,
            library,
            pick_documents,
            pick_folder,
            open_document,
            reload_document,
            save_document,
            save_document_as,
            export_file,
            load_image,
            resolve_link,
            resolve_wiki,
            folder_tree,
            search_folder,
            backlinks,
            set_pinned,
            set_progress,
            forget_recent,
            clear_recents,
            forget_folder,
            restore_from_bin,
            purge_from_bin,
            empty_bin,
            open_external,
            reveal_in_folder,
            reset_folder_permissions,
            open_privacy_settings,
            watch_files,
            list_versions,
            read_version,
            clear_versions,
            search_everything,
            get_annotations,
            set_annotations,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Markova");

    app.run(|_app, _event| {
        // macOS delivers "Open With" and double-clicked files as an Opened event.
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = &_event {
            let paths = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
            accept_external_paths(_app, paths);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::sanitize_file_name;

    #[test]
    fn navigation_is_limited_to_the_app() {
        let ok = |s: &str| super::is_app_url(&url::Url::parse(s).unwrap());
        assert!(ok("tauri://localhost/index.html"));
        assert!(ok("http://tauri.localhost/"));
        assert!(!ok("https://example.com/"));
        assert!(!ok("file:///etc/passwd"));
        assert!(!ok("http://localhost:8080/"));
    }

    #[test]
    fn file_names_are_cleaned() {
        assert_eq!(sanitize_file_name("a/b:c.md", "docx"), "a-b-c.docx");
        assert_eq!(sanitize_file_name("  ", "md"), "Untitled.md");
        assert_eq!(sanitize_file_name("Report.md", "html"), "Report.html");
    }
}
