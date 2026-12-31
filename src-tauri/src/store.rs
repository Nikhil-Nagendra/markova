//! Local persistence: recent files, pinned files, opened folders and per-file
//! reading positions. Stored as one JSON file in the OS app-data folder.
//! Nothing here ever leaves the machine.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_RECENTS: usize = 60;
const MAX_FOLDERS: usize = 12;
/// Removed items stay in the bin for 7 days.
pub const BIN_DAYS: u64 = 7;
const BIN_MS: u64 = BIN_DAYS * 24 * 60 * 60 * 1000;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub path: String,
    pub name: String,
    pub opened_at: u64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub preview: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub words: u64,
    /// Reading position as a fraction 0..1 of the document height.
    #[serde(default)]
    pub progress: f64,
}

/// Something removed from the library, kept for `BIN_DAYS` so it can be restored.
/// Only the library entry is binned; Markova never deletes your files.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Binned {
    /// "recent" or "folder"
    pub kind: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recent: Option<Recent>,
    pub removed_at: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Data {
    #[serde(default)]
    pub recents: Vec<Recent>,
    #[serde(default)]
    pub folders: Vec<String>,
    #[serde(default)]
    pub bin: Vec<Binned>,
}

impl Data {
    fn purge_expired(&mut self, now: u64) {
        self.bin.retain(|b| now.saturating_sub(b.removed_at) < BIN_MS);
    }

    fn bin_recent(&mut self, r: Recent, now: u64) {
        self.bin.retain(|b| !(b.kind == "recent" && b.path == r.path));
        self.bin.insert(0, Binned { kind: "recent".into(), path: r.path.clone(), recent: Some(r), removed_at: now });
    }
}

pub struct Store {
    file: PathBuf,
    data: Mutex<Data>,
}

impl Store {
    pub fn load(dir: &Path) -> Self {
        let file = dir.join("library.json");
        let mut data = fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str::<Data>(&s).ok())
            .unwrap_or_default();
        data.purge_expired(now_ms());
        Store { file, data: Mutex::new(data) }
    }

    pub fn snapshot(&self) -> Data {
        self.data.lock().map(|d| d.clone()).unwrap_or_default()
    }

    fn save(&self, data: &Data) {
        // Write to a temp file and rename, so a crash never leaves a half-written library.
        if let Some(parent) = self.file.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let tmp = self.file.with_extension("json.tmp");
        if let Ok(json) = serde_json::to_string_pretty(data) {
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, &self.file);
            }
        }
    }

    fn update<F: FnOnce(&mut Data)>(&self, f: F) -> Data {
        let mut guard = match self.data.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        };
        f(&mut guard);
        guard.purge_expired(now_ms());
        let copy = guard.clone();
        drop(guard);
        self.save(&copy);
        copy
    }

    pub fn touch(&self, entry: Recent) -> Data {
        self.update(|d| {
            let old = d.recents.iter().position(|r| r.path == entry.path);
            let mut e = entry;
            if let Some(i) = old {
                let prev = d.recents.remove(i);
                e.pinned = prev.pinned;
                if e.progress == 0.0 {
                    e.progress = prev.progress;
                }
            }
            // Opening a file again takes it out of the bin.
            d.bin.retain(|b| !(b.kind == "recent" && b.path == e.path));
            d.recents.insert(0, e);
            // Keep pinned entries no matter what, trim the rest.
            let mut kept = 0usize;
            d.recents.retain(|r| {
                if r.pinned {
                    return true;
                }
                kept += 1;
                kept <= MAX_RECENTS
            });
        })
    }

    pub fn set_pinned(&self, path: &str, pinned: bool) -> Data {
        self.update(|d| {
            if let Some(r) = d.recents.iter_mut().find(|r| r.path == path) {
                r.pinned = pinned;
            }
        })
    }

    pub fn set_progress(&self, path: &str, progress: f64) {
        let p = if progress.is_finite() { progress.clamp(0.0, 1.0) } else { 0.0 };
        self.update(|d| {
            if let Some(r) = d.recents.iter_mut().find(|r| r.path == path) {
                r.progress = p;
            }
        });
    }

    pub fn remove(&self, path: &str) -> Data {
        let now = now_ms();
        self.update(|d| {
            if let Some(i) = d.recents.iter().position(|r| r.path == path) {
                let r = d.recents.remove(i);
                d.bin_recent(r, now);
            }
        })
    }

    pub fn clear(&self) -> Data {
        let now = now_ms();
        self.update(|d| {
            let (keep, gone): (Vec<_>, Vec<_>) = std::mem::take(&mut d.recents).into_iter().partition(|r| r.pinned);
            d.recents = keep;
            for r in gone.into_iter().rev() {
                d.bin_recent(r, now);
            }
        })
    }

    /// Put a binned item back where it was.
    pub fn restore(&self, kind: &str, path: &str) -> Data {
        self.update(|d| {
            let Some(i) = d.bin.iter().position(|b| b.kind == kind && b.path == path) else { return };
            let b = d.bin.remove(i);
            match (b.kind.as_str(), b.recent) {
                ("recent", Some(r)) => {
                    if !d.recents.iter().any(|x| x.path == r.path) {
                        let at = d.recents.iter().position(|x| x.opened_at < r.opened_at).unwrap_or(d.recents.len());
                        d.recents.insert(at, r);
                    }
                }
                ("folder", _) if !d.folders.contains(&b.path) => d.folders.push(b.path),
                _ => {}
            }
        })
    }

    /// Remove one item from the bin for good.
    pub fn purge(&self, kind: &str, path: &str) -> Data {
        self.update(|d| d.bin.retain(|b| !(b.kind == kind && b.path == path)))
    }

    pub fn empty_bin(&self) -> Data {
        self.update(|d| d.bin.clear())
    }

    pub fn add_folder(&self, path: &str) -> Data {
        self.update(|d| {
            d.folders.retain(|f| f != path);
            d.folders.insert(0, path.to_string());
            d.folders.truncate(MAX_FOLDERS);
        })
    }

    pub fn remove_folder(&self, path: &str) -> Data {
        let now = now_ms();
        self.update(|d| {
            if d.folders.iter().any(|f| f == path) {
                d.folders.retain(|f| f != path);
                d.bin.retain(|b| !(b.kind == "folder" && b.path == path));
                d.bin.insert(0, Binned { kind: "folder".into(), path: path.to_string(), recent: None, removed_at: now });
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(path: &str) -> Recent {
        Recent { path: path.into(), name: path.into(), ..Default::default() }
    }

    #[test]
    fn touch_moves_to_front_and_keeps_pin() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::load(dir.path());
        s.touch(rec("/a.md"));
        s.touch(rec("/b.md"));
        s.set_pinned("/a.md", true);
        let d = s.touch(rec("/a.md"));
        assert_eq!(d.recents[0].path, "/a.md");
        assert!(d.recents[0].pinned);
        // Persisted and reloadable.
        let again = Store::load(dir.path()).snapshot();
        assert_eq!(again.recents.len(), 2);
    }

    #[test]
    fn removed_items_go_to_the_bin_and_come_back() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::load(dir.path());
        s.touch(rec("/a.md"));
        s.touch(rec("/b.md"));
        s.add_folder("/notes");
        let d = s.remove("/a.md");
        assert_eq!(d.recents.len(), 1);
        assert_eq!(d.bin.len(), 1);
        s.remove_folder("/notes");
        let d = s.restore("recent", "/a.md");
        assert!(d.recents.iter().any(|r| r.path == "/a.md"));
        let d = s.restore("folder", "/notes");
        assert_eq!(d.folders, vec!["/notes".to_string()]);
        assert!(d.bin.is_empty());
    }

    #[test]
    fn clear_keeps_pins_and_bins_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::load(dir.path());
        s.touch(rec("/a.md"));
        s.touch(rec("/b.md"));
        s.set_pinned("/a.md", true);
        let d = s.clear();
        assert_eq!(d.recents.len(), 1);
        assert_eq!(d.bin.len(), 1);
        assert_eq!(s.empty_bin().bin.len(), 0);
    }

    #[test]
    fn bin_entries_expire_after_seven_days() {
        let dir = tempfile::tempdir().unwrap();
        let old = now_ms() - (BIN_MS + 1000);
        let fresh = now_ms() - 1000;
        let data = Data {
            bin: vec![
                Binned { kind: "folder".into(), path: "/old".into(), recent: None, removed_at: old },
                Binned { kind: "folder".into(), path: "/new".into(), recent: None, removed_at: fresh },
            ],
            ..Default::default()
        };
        fs::write(dir.path().join("library.json"), serde_json::to_string(&data).unwrap()).unwrap();
        let s = Store::load(dir.path());
        let bin = s.snapshot().bin;
        assert_eq!(bin.len(), 1);
        assert_eq!(bin[0].path, "/new");
    }

    #[test]
    fn opening_a_file_again_takes_it_out_of_the_bin() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::load(dir.path());
        s.touch(rec("/a.md"));
        s.remove("/a.md");
        let d = s.touch(rec("/a.md"));
        assert!(d.bin.is_empty());
    }

    #[test]
    fn corrupt_file_starts_empty() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("library.json"), "{not json").unwrap();
        let s = Store::load(dir.path());
        assert!(s.snapshot().recents.is_empty());
    }
}
