//! Reading documents, images and folders from disk, within the limits set by `access`.

use crate::access::{self, is_doc_path, is_image_path, MAX_DOC_BYTES, MAX_IMAGE_BYTES};
use base64::Engine;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub path: String,
    pub name: String,
    pub dir: String,
    pub content: String,
    pub modified: u64,
    pub size: u64,
    pub readonly: bool,
}

pub fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Errors that start with this marker mean the OS refused access (for example macOS
/// privacy protection on Downloads, Desktop or Documents). The front end offers a fix.
pub const PERMISSION_MARKER: &str = "PERMISSION_DENIED:";

fn io_error(action: &str, path: &Path, e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        format!("{PERMISSION_MARKER}{}", path.to_string_lossy())
    } else {
        format!("Could not {action}: {e}")
    }
}

pub fn read_doc(path: &Path) -> Result<Document, String> {
    let meta = fs::metadata(path).map_err(|e| io_error("open file", path, e))?;
    if meta.len() > MAX_DOC_BYTES {
        return Err("This file is larger than 32 MB and cannot be opened".into());
    }
    let bytes = fs::read(path).map_err(|e| io_error("read file", path, e))?;
    let mut content = decode_text(&bytes);
    if content.starts_with('\u{feff}') {
        content.remove(0);
    }
    Ok(Document {
        path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        dir: path
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        content,
        modified: modified_ms(path),
        size: meta.len(),
        readonly: meta.permissions().readonly(),
    })
}

/// Decode UTF-8, UTF-16 (with BOM) or fall back to Latin-1 so odd files still open.
fn decode_text(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && (bytes[0] == 0xFF && bytes[1] == 0xFE || bytes[0] == 0xFE && bytes[1] == 0xFF) {
        let le = bytes[0] == 0xFF;
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
            .collect();
        return String::from_utf16_lossy(&units);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    }
}

/// Write a document atomically: temp file in the same folder, then rename over the original.
pub fn write_doc(path: &Path, content: &str) -> Result<u64, String> {
    let dir = path.parent().ok_or("Invalid path")?;
    let name = path.file_name().ok_or("Invalid path")?.to_string_lossy();
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = dir.join(format!(".{name}.{}-{nanos}.markova-tmp", std::process::id()));
    // `create_new` fails if anything, including a symlink, already has this name.
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|e| format!("Could not save: {e}"))?;
    if let Err(e) = file.write_all(content.as_bytes()).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&tmp);
        return Err(format!("Could not save: {e}"));
    }
    drop(file);
    // Keep the original permissions when replacing an existing file.
    if let Ok(meta) = fs::metadata(path) {
        let _ = fs::set_permissions(&tmp, meta.permissions());
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save: {e}")
    })?;
    Ok(modified_ms(path))
}

/// Strip Markdown syntax to get a short plain-text preview, a title and a word count.
pub fn summarize(content: &str, fallback_title: &str) -> (String, String, u64) {
    let mut body = content;
    let mut fm_title: Option<String> = None;
    if let Some(rest) = content.strip_prefix("---\n").or_else(|| content.strip_prefix("---\r\n")) {
        if let Some(end) = rest.find("\n---") {
            for line in rest[..end].lines() {
                if let Some(v) = line.strip_prefix("title:") {
                    let t = v.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
                    if !t.is_empty() {
                        fm_title = Some(t);
                    }
                }
            }
            body = rest[end + 4..].trim_start_matches(['-', '\r', '\n']);
        }
    }
    let mut title = fm_title;
    let mut preview = String::new();
    let mut in_code = false;
    let mut in_math = false;
    for line in body.lines() {
        let t = line.trim();
        if t.starts_with("```") || t.starts_with("~~~") {
            in_code = !in_code;
            continue;
        }
        if !in_code && t.starts_with("$$") {
            // `$$` on its own opens or closes a block; `$$x$$` is complete on one line.
            if !(t.len() >= 4 && t.ends_with("$$")) {
                in_math = !in_math;
            }
            continue;
        }
        if in_code || in_math || t.is_empty() || t.starts_with('|') || t.starts_with("<") || t.starts_with("![") {
            continue;
        }
        if t.starts_with('#') {
            let h = t.trim_start_matches('#').trim();
            if title.is_none() && !h.is_empty() {
                title = Some(strip_inline(h));
            }
            continue;
        }
        if preview.chars().count() < 220 {
            let rest = t.trim_start_matches(|c: char| c == '>' || c == '-' || c == '*' || c == '+' || c.is_ascii_digit() || c == '.' || c == ')' || c == ' ');
            let rest = rest
                .strip_prefix("[ ] ")
                .or_else(|| rest.strip_prefix("[x] "))
                .or_else(|| rest.strip_prefix("[X] "))
                .unwrap_or(rest);
            // A callout marker such as `[!NOTE]` is styling, not text.
            let rest = match rest.strip_prefix("[!").and_then(|r| r.split_once(']')) {
                Some((kind, after)) if kind.chars().all(|c| c.is_ascii_alphabetic()) => after.trim_start(),
                _ => rest,
            };
            let mut plain = strip_math(rest);
            if plain.matches("==").count() >= 2 {
                plain = plain.replace("==", "");
            }
            let clean = strip_inline(&plain);
            if !clean.is_empty() {
                if !preview.is_empty() {
                    preview.push(' ');
                }
                preview.push_str(&clean);
            }
        }
    }
    if preview.chars().count() > 220 {
        preview = preview.chars().take(217).collect::<String>() + "...";
    }
    let words = body.split_whitespace().filter(|w| w.chars().any(|c| c.is_alphanumeric())).count() as u64;
    (title.unwrap_or_else(|| fallback_title.to_string()), preview, words)
}

/// Remove `$...$` delimiters. Plain contents such as `$n$` are kept; TeX that would
/// read as noise is dropped. Prices like `$5 and $10` are left alone.
fn strip_math(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < chars.len() {
        let opens = chars[i] == '$'
            && (i == 0 || chars[i - 1] != '\\')
            && chars.get(i + 1).is_some_and(|c| !c.is_whitespace() && *c != '$');
        let close = opens
            .then(|| (i + 2..chars.len()).find(|&j| chars[j] == '$'))
            .flatten()
            .filter(|&j| !chars[j - 1].is_whitespace() && !chars.get(j + 1).is_some_and(char::is_ascii_digit));
        match close {
            Some(j) => {
                let inner = &chars[i + 1..j];
                if !inner.iter().any(|c| "\\^_{}".contains(*c)) {
                    out.extend(inner);
                }
                i = j + 1;
            }
            None => {
                out.push(chars[i]);
                i += 1;
            }
        }
    }
    out
}

fn strip_inline(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '*' | '_' | '`' | '~' => {}
            '[' if chars.peek() == Some(&'[') => {
                // [[wiki link|label]]: keep the label, or the target when there is none.
                chars.next();
                let mut inner = String::new();
                while let Some(n) = chars.next() {
                    if n == ']' && chars.peek() == Some(&']') {
                        chars.next();
                        break;
                    }
                    inner.push(n);
                }
                out.push_str(inner.rsplit('|').next().unwrap_or(&inner));
            }
            '[' if chars.peek() == Some(&'^') => {
                // Footnote reference.
                for n in chars.by_ref() {
                    if n == ']' {
                        break;
                    }
                }
            }
            '[' => {
                // Keep link text, drop the target.
                let mut text = String::new();
                for n in chars.by_ref() {
                    if n == ']' {
                        break;
                    }
                    text.push(n);
                }
                if chars.peek() == Some(&'(') {
                    for n in chars.by_ref() {
                        if n == ')' {
                            break;
                        }
                    }
                }
                out.push_str(text.trim_start_matches('['));
            }
            _ => out.push(c),
        }
    }
    out.trim().to_string()
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("avif") => "image/avif",
        _ => "application/octet-stream",
    }
}

/// `\\host\share` or `//host/share`. On Windows, merely looking such a path up
/// contacts that host and can send it the user's login hash.
fn is_network_path(path: &str) -> bool {
    let mut c = path.chars();
    matches!((c.next(), c.next()), (Some('/' | '\\'), Some('/' | '\\')))
}

/// Turn a link or image target from a document into a local path.
/// Returns `None` for web URLs and anything that is not a plain file reference.
pub fn resolve_relative(doc: &Path, target: &str) -> Option<PathBuf> {
    let target = target.trim();
    if target.is_empty() || target.starts_with('#') {
        return None;
    }
    let lower = target.to_ascii_lowercase();
    if lower.starts_with("file://") {
        let url = url::Url::parse(target).ok()?;
        if url.host_str().is_some_and(|h| h != "localhost") {
            return None;
        }
        let path = url.to_file_path().ok()?;
        return (!is_network_path(&path.to_string_lossy())).then_some(path);
    }
    // Anything with a URL scheme (http:, data:, javascript:, ...) is not a local file.
    // A single letter before ':' is a Windows drive, which we allow.
    if let Some(i) = target.find(':') {
        if i != 1 {
            return None;
        }
    }
    let clean = target.split(['#', '?']).next()?;
    let decoded = percent_encoding::percent_decode_str(clean).decode_utf8().ok()?;
    if is_network_path(&decoded) {
        return None;
    }
    let p = Path::new(decoded.as_ref());
    let full = if p.is_absolute() { p.to_path_buf() } else { doc.parent()?.join(p) };
    Some(full)
}

pub fn image_data_url(doc: &Path, src: &str) -> Result<String, String> {
    let path = resolve_relative(doc, src).ok_or("Not a local image")?;
    let path = access::canonical(&path).ok_or("Image not found")?;
    if !is_image_path(&path) {
        return Err("Not an image file".into());
    }
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("Image is too large".into());
    }
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(format!(
        "data:{};base64,{}",
        mime_for(&path),
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeNode>>,
}

const SKIP_DIRS: &[&str] = &["node_modules", "target", "dist", "build", "vendor", "__pycache__", "venv"];
const MAX_TREE_ENTRIES: usize = 5000;

pub fn list_tree(dir: &Path) -> TreeNode {
    let mut budget = MAX_TREE_ENTRIES;
    let root = access::canonical(dir).unwrap_or_else(|| dir.to_path_buf());
    let children = walk(dir, &root, 0, &mut budget);
    TreeNode {
        name: dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| dir.to_string_lossy().into_owned()),
        path: dir.to_string_lossy().into_owned(),
        is_dir: true,
        children: Some(children),
    }
}

fn walk(dir: &Path, root: &Path, depth: usize, budget: &mut usize) -> Vec<TreeNode> {
    if depth > 8 || *budget == 0 {
        return vec![];
    }
    let Ok(rd) = fs::read_dir(dir) else { return vec![] };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
    let mut dirs = vec![];
    let mut files = vec![];
    for e in entries {
        if *budget == 0 {
            break;
        }
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        // Symlinked folders can loop, and a symlinked file is only listed when it
        // leads to another document inside the opened folder. Otherwise search would
        // read whatever it points at.
        if ft.is_symlink() {
            let inside = access::canonical(&e.path())
                .is_some_and(|t| t.is_file() && is_doc_path(&t) && t.starts_with(root));
            if !inside {
                continue;
            }
        }
        let path = e.path();
        if ft.is_dir() {
            if SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            let kids = walk(&path, root, depth + 1, budget);
            if !kids.is_empty() {
                dirs.push(TreeNode { name, path: path.to_string_lossy().into_owned(), is_dir: true, children: Some(kids) });
            }
        } else if is_doc_path(&path) && !name.to_ascii_lowercase().ends_with(".txt") {
            *budget -= 1;
            files.push(TreeNode { name, path: path.to_string_lossy().into_owned(), is_dir: false, children: None });
        }
    }
    dirs.extend(files);
    dirs
}

pub fn collect_files(node: &TreeNode, out: &mut Vec<PathBuf>) {
    if node.is_dir {
        for c in node.children.iter().flatten() {
            collect_files(c, out);
        }
    } else {
        out.push(PathBuf::from(&node.path));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub line: usize,
    pub snippet: String,
}

/// Case-insensitive search across every Markdown file in a folder.
pub fn search_folder(dir: &Path, query: &str, limit: usize) -> Vec<SearchHit> {
    let tree = list_tree(dir);
    let mut files = vec![];
    collect_files(&tree, &mut files);
    search_files(files, query, limit)
}

/// Case-insensitive search across a list of files.
pub fn search_files(files: Vec<PathBuf>, query: &str, limit: usize) -> Vec<SearchHit> {
    let q = query.to_lowercase();
    if q.trim().is_empty() {
        return vec![];
    }
    let mut hits = vec![];
    for f in files {
        let Ok(meta) = fs::metadata(&f) else { continue };
        if meta.len() > 4 * 1024 * 1024 {
            continue;
        }
        let Ok(text) = fs::read_to_string(&f) else { continue };
        let name = f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let name_match = name.to_lowercase().contains(&q);
        let mut found = 0usize;
        for (i, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&q) {
                found += 1;
                hits.push(SearchHit {
                    path: f.to_string_lossy().into_owned(),
                    name: name.clone(),
                    line: i + 1,
                    snippet: snippet_around(line, &q),
                });
                if hits.len() >= limit {
                    return hits;
                }
                // At most three matches per file keeps results readable.
                if found >= 3 {
                    break;
                }
            }
        }
        if name_match && found == 0 {
            hits.push(SearchHit { path: f.to_string_lossy().into_owned(), name, line: 0, snippet: String::new() });
        }
    }
    hits
}

fn snippet_around(line: &str, q: &str) -> String {
    let chars: Vec<char> = line.trim().chars().collect();
    let lower: String = chars.iter().collect::<String>().to_lowercase();
    let pos = lower.find(q).map(|b| lower[..b].chars().count()).unwrap_or(0);
    let start = pos.saturating_sub(60);
    let end = (pos + q.chars().count() + 100).min(chars.len());
    let mut s: String = chars[start..end].iter().collect();
    if start > 0 {
        s = format!("...{s}");
    }
    if end < chars.len() {
        s.push_str("...");
    }
    s
}

/// Files in `dir` that link to `target` with a [[wiki link]] or a Markdown link to its file name.
pub fn backlinks(dir: &Path, target: &Path) -> Vec<SearchHit> {
    let stem = target.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let file = target.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    if stem.is_empty() {
        return vec![];
    }
    let encoded = file.replace(' ', "%20");
    let tree = list_tree(dir);
    let mut files = vec![];
    collect_files(&tree, &mut files);
    let mut hits = vec![];
    for f in files {
        if access::canonical(&f).as_deref() == Some(target) {
            continue;
        }
        let Ok(text) = fs::read_to_string(&f) else { continue };
        for (i, line) in text.lines().enumerate() {
            let l = line.to_lowercase();
            let wiki = l.contains(&format!("[[{stem}]]")) || l.contains(&format!("[[{stem}|")) || l.contains(&format!("[[{stem}#"));
            let md = l.contains(&format!("({file}")) || l.contains(&format!("/{file}")) || l.contains(&format!("({encoded}")) || l.contains(&format!("/{encoded}"));
            if wiki || md {
                hits.push(SearchHit {
                    path: f.to_string_lossy().into_owned(),
                    name: f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                    line: i + 1,
                    snippet: snippet_around(line, &stem),
                });
                break;
            }
        }
        if hits.len() >= 200 {
            break;
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_reads_frontmatter_title_and_preview() {
        let md = "---\ntitle: \"Field notes\"\ntags: [a]\n---\n\n# Ignored heading\n\nThe **quick** [fox](x.md) jumps.\n\n```\ncode here\n```\n";
        let (title, preview, words) = summarize(md, "file");
        assert_eq!(title, "Field notes");
        assert_eq!(preview, "The quick fox jumps.");
        assert!(words >= 4);
    }

    #[test]
    fn summary_handles_tasks_and_wiki_links() {
        let (_, preview, _) = summarize("# T\n\n- [ ] Pack socks\n- [x] Done\n\nSee [[other note|the other]] and [[plain]].\n", "f");
        assert_eq!(preview, "Pack socks Done See the other and plain.");
    }

    #[test]
    fn summary_drops_callout_math_and_footnote_markup() {
        let md = "> [!NOTE]\n> Callout works.\n\n$$\n\\sum_i x_i\n$$\n\nMath $e^{i\\pi}+1=0$ for $n$ ==items==.[^1]\n\nCosts $5 and $10.\n";
        let (_, preview, _) = summarize(md, "f");
        assert_eq!(preview, "Callout works. Math  for n items. Costs $5 and $10.");
    }

    #[test]
    fn resolve_rejects_urls_and_accepts_relative() {
        let doc = Path::new("/notes/a/doc.md");
        assert!(resolve_relative(doc, "https://example.com/x.png").is_none());
        assert!(resolve_relative(doc, "javascript:alert(1)").is_none());
        assert!(resolve_relative(doc, "data:image/png;base64,xx").is_none());
        assert_eq!(resolve_relative(doc, "img/My%20Pic.png").unwrap(), PathBuf::from("/notes/a/img/My Pic.png"));
    }

    #[test]
    fn resolve_rejects_network_paths() {
        let doc = Path::new("/notes/a/doc.md");
        for t in [
            "//host/share/x.png",
            "\\\\host\\share\\x.png",
            "\\/host/share/x.png",
            "%5C%5Chost%5Cshare%5Cx.png",
            "%2F%2Fhost/share/x.png",
            "file://host/share/x.png",
        ] {
            assert!(resolve_relative(doc, t).is_none(), "{t}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn links_leading_outside_the_folder_are_not_searched() {
        let root = tempfile::tempdir().unwrap();
        let inner = root.path().join("inner");
        fs::create_dir(&inner).unwrap();
        fs::write(root.path().join("secret.txt"), "hunter2").unwrap();
        fs::write(inner.join("real.md"), "hello").unwrap();
        std::os::unix::fs::symlink(root.path().join("secret.txt"), inner.join("leak.md")).unwrap();
        std::os::unix::fs::symlink(inner.join("real.md"), inner.join("alias.md")).unwrap();
        assert!(search_folder(&inner, "hunter2", 10).is_empty());
        assert_eq!(search_folder(&inner, "hello", 10).len(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn save_does_not_write_through_a_planted_link() {
        let dir = tempfile::tempdir().unwrap();
        let victim = dir.path().join("victim");
        let doc = dir.path().join("w.md");
        fs::write(&victim, "keep").unwrap();
        fs::write(&doc, "old").unwrap();
        std::os::unix::fs::symlink(&victim, dir.path().join(".w.md.markova-tmp")).unwrap();
        write_doc(&doc, "new").unwrap();
        assert_eq!(fs::read_to_string(&victim).unwrap(), "keep");
        assert_eq!(fs::read_to_string(&doc).unwrap(), "new");
    }

    #[test]
    fn image_loader_refuses_non_images() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("d.md");
        fs::write(&doc, "x").unwrap();
        fs::write(dir.path().join("secret.txt"), "pw").unwrap();
        fs::write(dir.path().join("p.png"), [0x89, b'P', b'N', b'G']).unwrap();
        assert!(image_data_url(&doc, "secret.txt").is_err());
        assert!(image_data_url(&doc, "p.png").unwrap().starts_with("data:image/png;base64,"));
    }

    #[test]
    fn decodes_utf16_and_latin1() {
        let utf16: Vec<u8> = [0xFF, 0xFE].into_iter().chain("hi".encode_utf16().flat_map(|u| u.to_le_bytes())).collect();
        assert_eq!(decode_text(&utf16), "hi");
        assert_eq!(decode_text(&[0x63, 0x61, 0x66, 0xE9]), "café");
    }

    #[test]
    fn permission_errors_are_marked() {
        let e = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert!(io_error("read file", Path::new("/x.md"), e).starts_with(PERMISSION_MARKER));
        let e = std::io::Error::from(std::io::ErrorKind::NotFound);
        assert!(!io_error("read file", Path::new("/x.md"), e).starts_with(PERMISSION_MARKER));
    }

    #[test]
    fn atomic_write_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("w.md");
        fs::write(&p, "old").unwrap();
        write_doc(&p, "new").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "new");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
