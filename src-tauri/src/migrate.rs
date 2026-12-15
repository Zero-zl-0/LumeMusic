use std::fs;
use std::path::{Path, PathBuf};

const OLD_IDENTIFIER: &str = "com.glassmusic.player";
const NEW_IDENTIFIER: &str = "com.lumemusic.player";
const OLD_DATABASE: &str = "glassmusic.db";
const NEW_DATABASE: &str = "lumemusic.db";
const SIDECARS: [&str; 3] = ["-wal", "-shm", "-journal"];

// Move the legacy identifier directories before Tauri creates the new ones,
// so the WebView data (local music, platform logins) moves together with the
// SQLite database. Runs before any WebView or database is opened.
pub fn migrate_legacy_data() {
    for root in data_roots() {
        let from = root.join(OLD_IDENTIFIER);
        let to = root.join(NEW_IDENTIFIER);
        if from.is_dir() && !to.exists() {
            if let Err(error) = fs::rename(&from, &to) {
                eprintln!("无法迁移旧版数据目录 {}: {error}", from.display());
            }
        }
    }
    for root in data_roots() {
        migrate_database(&root.join(OLD_IDENTIFIER), &root.join(NEW_IDENTIFIER));
    }
}

fn migrate_database(old_dir: &Path, new_dir: &Path) {
    let target = new_dir.join(NEW_DATABASE);
    if target.exists() {
        return;
    }
    let Some(source) = [old_dir, new_dir]
        .into_iter()
        .map(|dir| dir.join(OLD_DATABASE))
        .find(|path| path.is_file())
    else {
        return;
    };
    let Some(source_dir) = source.parent() else {
        return;
    };
    if fs::create_dir_all(new_dir).is_err() {
        return;
    }
    for suffix in std::iter::once("").chain(SIDECARS) {
        let from = source_dir.join(format!("{OLD_DATABASE}{suffix}"));
        if !from.is_file() {
            continue;
        }
        let to = new_dir.join(format!("{NEW_DATABASE}{suffix}"));
        if to.exists() {
            continue;
        }
        if let Err(rename) = fs::rename(&from, &to) {
            if let Err(copy) = fs::copy(&from, &to) {
                eprintln!(
                    "无法迁移数据库文件 {}: {rename}; {copy}",
                    from.display()
                );
                continue;
            }
            let _ = fs::remove_file(&from);
        }
    }
}

#[cfg(target_os = "windows")]
fn data_roots() -> Vec<PathBuf> {
    ["APPDATA", "LOCALAPPDATA"]
        .into_iter()
        .filter_map(|key| std::env::var_os(key).map(PathBuf::from))
        .collect()
}

#[cfg(target_os = "macos")]
fn data_roots() -> Vec<PathBuf> {
    home().map(|home| vec![home.join("Library/Application Support")]).unwrap_or_default()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn data_roots() -> Vec<PathBuf> {
    let Some(home) = home() else {
        return Vec::new();
    };
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".config"));
    let data = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".local/share"));
    vec![config, data]
}

#[cfg(unix)]
fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

#[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
fn data_roots() -> Vec<PathBuf> {
    Vec::new()
}
