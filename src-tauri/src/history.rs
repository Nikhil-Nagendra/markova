//! Version history: before Markova overwrites a file, the previous content is
//! kept in the app-data folder for 30 days, so any save can be undone.
//! Layout: <app data>/history/<key>/path.txt and <key>/<millis>.md

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

pub const KEEP_DAYS: u64 = 30;
const KEEP_MS: u64 = KEEP_DAYS * 24 * 60 * 60 * 1000;
const MAX_VERSIONS: usize = 100;
/// Several saves in a short burst (typing then ⌘S, ticking tasks) keep one version:
/// the state from before the burst.
const BURST_MS: u64 = 60 * 1000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: String,
    pub saved_at: u64,
    pub size: u64,
}

/// FNV-1a, stable across Rust versions (unlike `DefaultHasher`).
fn key_for(path: &Path) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in path.to_string_lossy().as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub struct History {
    root: PathBuf,
}

impl History {
    pub fn new(app_data: &Path) -> Self {
        let h = History { root: app_data.join("history") };
        h.purge_expired(now_ms());
        h
    }

    fn dir(&self, doc: &Path) -> PathBuf {
        self.root.join(key_for(doc))
    }

    /// Keep `old` (the content about to be overwritten) as a version of `doc`.
    pub fn snapshot(&self, doc: &Path, old: &str, now: u64) {
        let dir = self.dir(doc);
        let versions = self.list(doc);
        if let Some(last) = versions.first() {
            if now.saturating_sub(last.saved_at) < BURST_MS {
                return;
            }
            if fs::read_to_string(dir.join(format!("{}.md", last.id))).map(|s| s == old).unwrap_or(false) {
                return;
            }
        }
        if fs::create_dir_all(&dir).is_err() {
            return;
        }
        let _ = fs::write(dir.join("path.txt"), doc.to_string_lossy().as_bytes());
        let _ = fs::write(dir.join(format!("{now}.md")), old.as_bytes());
        for v in self.list(doc).into_iter().skip(MAX_VERSIONS) {
            let _ = fs::remove_file(dir.join(format!("{}.md", v.id)));
        }
    }

    /// Newest first.
    pub fn list(&self, doc: &Path) -> Vec<Version> {
        let Ok(rd) = fs::read_dir(self.dir(doc)) else { return vec![] };
        let mut out: Vec<Version> = rd
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let id = name.strip_suffix(".md")?;
                let saved_at: u64 = id.parse().ok()?;
                Some(Version { id: id.to_string(), saved_at, size: e.metadata().map(|m| m.len()).unwrap_or(0) })
            })
            .collect();
        out.sort_by_key(|v| std::cmp::Reverse(v.saved_at));
        out
    }

    pub fn read(&self, doc: &Path, id: &str) -> Result<String, String> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
            return Err("Invalid version".into());
        }
        fs::read_to_string(self.dir(doc).join(format!("{id}.md"))).map_err(|_| "Version not found".into())
    }

    pub fn clear(&self, doc: &Path) {
        let _ = fs::remove_dir_all(self.dir(doc));
    }

    pub fn purge_expired(&self, now: u64) {
        let Ok(rd) = fs::read_dir(&self.root) else { return };
        for d in rd.flatten() {
            let dir = d.path();
            let Ok(files) = fs::read_dir(&dir) else { continue };
            let mut kept = 0;
            for f in files.flatten() {
                let name = f.file_name().to_string_lossy().into_owned();
                let Some(ts) = name.strip_suffix(".md").and_then(|s| s.parse::<u64>().ok()) else { continue };
                if now.saturating_sub(ts) >= KEEP_MS {
                    let _ = fs::remove_file(f.path());
                } else {
                    kept += 1;
                }
            }
            if kept == 0 {
                let _ = fs::remove_dir_all(&dir);
            }
        }
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_versions_and_skips_bursts_and_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let h = History::new(dir.path());
        let doc = Path::new("/notes/a.md");
        let t = now_ms();
        h.snapshot(doc, "v1", t);
        h.snapshot(doc, "v2", t + 1000); // inside the burst window: skipped
        assert_eq!(h.list(doc).len(), 1);
        h.snapshot(doc, "v1", t + BURST_MS + 1); // same as last: skipped
        assert_eq!(h.list(doc).len(), 1);
        h.snapshot(doc, "v3", t + 2 * BURST_MS);
        let list = h.list(doc);
        assert_eq!(list.len(), 2);
        assert_eq!(h.read(doc, &list[0].id).unwrap(), "v3");
        assert!(h.read(doc, "../../etc/passwd").is_err());
    }

    #[test]
    fn old_versions_expire() {
        let dir = tempfile::tempdir().unwrap();
        let h = History::new(dir.path());
        let doc = Path::new("/notes/a.md");
        let now = now_ms();
        h.snapshot(doc, "old", now - KEEP_MS - 10);
        h.purge_expired(now);
        assert!(h.list(doc).is_empty());
    }
}
