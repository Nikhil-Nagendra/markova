//! Access control for the file system.
//!
//! The web front end never gets general file access. It can only ask the Rust
//! side to read or write paths that the user picked themselves: through a
//! native dialog, "Open With", drag and drop, or an earlier session (recents).
//! Everything else is refused here, so a bug in the front end or a hostile
//! document cannot reach the rest of the disk.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Extensions treated as Markdown documents.
pub const DOC_EXTENSIONS: &[&str] = &[
    "md", "markdown", "mdown", "mkd", "mkdn", "mdwn", "mdx", "mdtxt", "mdtext", "txt",
];

/// Extensions the reader will load as images referenced from a document.
pub const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif",
];

/// Largest document we will open (32 MB). Bigger files are almost certainly not prose.
pub const MAX_DOC_BYTES: u64 = 32 * 1024 * 1024;
/// Largest image we will inline (40 MB).
pub const MAX_IMAGE_BYTES: u64 = 40 * 1024 * 1024;

fn has_ext(path: &Path, list: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| list.iter().any(|x| x.eq_ignore_ascii_case(e)))
        .unwrap_or(false)
}

pub fn is_doc_path(path: &Path) -> bool {
    has_ext(path, DOC_EXTENSIONS)
}

pub fn is_image_path(path: &Path) -> bool {
    has_ext(path, IMAGE_EXTENSIONS)
}

/// Resolve a path to its canonical absolute form, following symlinks.
/// Returns `None` when the path does not exist.
pub fn canonical(path: &Path) -> Option<PathBuf> {
    dunce_canonicalize(path).ok()
}

/// `std::fs::canonicalize` on Windows returns `\\?\C:\...` paths. Strip that
/// prefix so paths stay readable and compare equal to what dialogs return.
fn dunce_canonicalize(path: &Path) -> std::io::Result<PathBuf> {
    let p = std::fs::canonicalize(path)?;
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            if !rest.starts_with("UNC\\") {
                return Ok(PathBuf::from(rest));
            }
        }
    }
    Ok(p)
}

#[derive(Default)]
pub struct Grants {
    files: Mutex<HashSet<PathBuf>>,
    dirs: Mutex<HashSet<PathBuf>>,
}

impl Grants {
    /// Grant a document the user chose. Returns its canonical path.
    pub fn grant_file(&self, path: &Path) -> Option<PathBuf> {
        let c = canonical(path)?;
        if !c.is_file() || !is_doc_path(&c) {
            return None;
        }
        self.files.lock().ok()?.insert(c.clone());
        Some(c)
    }

    /// Grant a path for writing that does not exist yet (Save As target chosen in a native dialog).
    pub fn grant_new_file(&self, path: &Path) -> Option<PathBuf> {
        if !is_doc_path(path) {
            return None;
        }
        let parent = canonical(path.parent()?)?;
        let full = parent.join(path.file_name()?);
        self.files.lock().ok()?.insert(full.clone());
        Some(full)
    }

    pub fn grant_dir(&self, path: &Path) -> Option<PathBuf> {
        let c = canonical(path)?;
        if !c.is_dir() {
            return None;
        }
        self.dirs.lock().ok()?.insert(c.clone());
        Some(c)
    }

    fn file_granted(&self, c: &Path) -> bool {
        self.files.lock().map(|f| f.contains(c)).unwrap_or(false)
    }

    fn under_granted_dir(&self, c: &Path) -> bool {
        self.dirs
            .lock()
            .map(|d| d.iter().any(|dir| c.starts_with(dir)))
            .unwrap_or(false)
    }

    /// May this document be read? It must be a Markdown file the user opened,
    /// or one inside a folder the user opened.
    pub fn check_doc(&self, path: &Path) -> Result<PathBuf, String> {
        let c = canonical(path).ok_or_else(|| "File not found".to_string())?;
        if !is_doc_path(&c) {
            return Err("Only Markdown and text files can be opened".into());
        }
        if self.file_granted(&c) || self.under_granted_dir(&c) {
            Ok(c)
        } else {
            Err("This file has not been opened by you yet".into())
        }
    }

    /// May this document be written? Same rule as reading, also covering Save As targets.
    pub fn check_writable_doc(&self, path: &Path) -> Result<PathBuf, String> {
        if let Some(c) = canonical(path) {
            return self.check_doc(&c);
        }
        // New file chosen through Save As.
        let parent = path
            .parent()
            .and_then(canonical)
            .ok_or_else(|| "Folder not found".to_string())?;
        let full = parent.join(path.file_name().ok_or("Invalid file name")?);
        if is_doc_path(&full) && (self.file_granted(&full) || self.under_granted_dir(&full)) {
            Ok(full)
        } else {
            Err("Not allowed to write this file".into())
        }
    }

    pub fn check_dir(&self, path: &Path) -> Result<PathBuf, String> {
        let c = canonical(path).ok_or_else(|| "Folder not found".to_string())?;
        if self.under_granted_dir(&c) {
            Ok(c)
        } else {
            Err("This folder has not been opened by you yet".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn refuses_files_that_were_not_granted() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.md");
        let b = dir.path().join("b.md");
        fs::write(&a, "# A").unwrap();
        fs::write(&b, "# B").unwrap();
        let g = Grants::default();
        g.grant_file(&a).unwrap();
        assert!(g.check_doc(&a).is_ok());
        assert!(g.check_doc(&b).is_err());
    }

    #[test]
    fn refuses_non_markdown_even_inside_granted_folder() {
        let dir = tempfile::tempdir().unwrap();
        let secret = dir.path().join("id_rsa");
        fs::write(&secret, "key").unwrap();
        let note = dir.path().join("note.md");
        fs::write(&note, "hi").unwrap();
        let g = Grants::default();
        g.grant_dir(dir.path()).unwrap();
        assert!(g.check_doc(&note).is_ok());
        assert!(g.check_doc(&secret).is_err());
        assert!(g.grant_file(&secret).is_none());
    }

    #[test]
    fn traversal_out_of_granted_folder_is_refused() {
        let root = tempfile::tempdir().unwrap();
        let inner = root.path().join("inner");
        fs::create_dir(&inner).unwrap();
        let outside = root.path().join("outside.md");
        fs::write(&outside, "x").unwrap();
        let g = Grants::default();
        g.grant_dir(&inner).unwrap();
        let sneaky = inner.join("..").join("outside.md");
        assert!(g.check_doc(&sneaky).is_err());
    }

    #[test]
    fn save_as_target_must_be_granted() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("new.md");
        let g = Grants::default();
        assert!(g.check_writable_doc(&target).is_err());
        g.grant_new_file(&target).unwrap();
        assert!(g.check_writable_doc(&target).is_ok());
        assert!(g.grant_new_file(&dir.path().join("evil.sh")).is_none());
    }
}
