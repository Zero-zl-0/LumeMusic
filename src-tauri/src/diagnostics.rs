//! Application diagnostics. Only accept events from the main WebView. Paths and
//! retention are owned by the application, never supplied by frontend callers.
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, WebviewWindow};

const LIMIT: usize = 256 * 1024;
const ACTIVE: &str = "runtime.jsonl";
const PREVIOUS: &str = "previous.jsonl";
const MEMORY_LIMIT: usize = 500;
static JOURNAL: OnceLock<Mutex<Journal>> = OnceLock::new();

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Debug,
    Info,
    Warn,
    Error,
}
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Area {
    App,
    Playback,
    Source,
    Network,
    Library,
    Account,
    Download,
    Update,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    time: u64,
    level: Level,
    area: Area,
    message: String,
    detail: String,
}

impl Entry {
    fn valid(&self) -> bool {
        self.time <= 8_640_000_000_000_000
            && !self.message.is_empty()
            && self.message.len() <= 240
            && self.detail.len() <= 768
            && !self
                .message
                .chars()
                .chain(self.detail.chars())
                .any(char::is_control)
    }
}

#[derive(Serialize)]
pub struct Snapshot {
    revision: u64,
    entries: Vec<Entry>,
    temporary: bool,
    skipped: usize,
}

struct Journal {
    dir: Option<PathBuf>,
    revision: u64,
    memory: VecDeque<Entry>,
    new_session: bool,
}

fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn read_segment(path: &Path, snapshot: &mut Snapshot) -> io::Result<()> {
    let file = match File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    let mut buffer = Vec::new();
    file.take(LIMIT as u64 + 1).read_to_end(&mut buffer)?;
    if buffer.len() > LIMIT {
        snapshot.skipped += 1;
    }
    for line in buffer.split(|b| *b == b'\n').filter(|b| !b.is_empty()) {
        match serde_json::from_slice::<Entry>(line) {
            Ok(row) if row.valid() => snapshot.entries.push(row),
            _ => snapshot.skipped += 1,
        }
    }
    Ok(())
}

impl Journal {
    fn new(dir: Option<PathBuf>) -> Self {
        Self {
            dir,
            revision: 1,
            memory: VecDeque::new(),
            new_session: true,
        }
    }

    fn persist(&mut self, entries: &[Entry]) -> io::Result<()> {
        let dir = self
            .dir
            .as_ref()
            .ok_or_else(|| io::Error::other("日志目录不可用"))?;
        fs::create_dir_all(dir)?;
        let path = dir.join(ACTIVE);
        let mut bytes = Vec::new();
        // A previous crash can leave a truncated final line.
        if self.new_session {
            bytes.push(b'\n');
        }
        for entry in entries {
            serde_json::to_writer(&mut bytes, entry)?;
            bytes.push(b'\n');
        }
        if bytes.len() > LIMIT {
            return Err(io::Error::other("日志批次过大"));
        }
        if let Ok(meta) = path.metadata() {
            if meta.len().saturating_add(bytes.len() as u64) > LIMIT as u64 {
                let previous = dir.join(PREVIOUS);
                remove(&previous)?;
                fs::rename(&path, previous)?;
            }
        }
        let mut file = OpenOptions::new().create(true).append(true).open(path)?;
        file.write_all(&bytes)?;
        self.new_session = false;
        Ok(())
    }

    fn append(&mut self, entries: Vec<Entry>) {
        if entries.is_empty() {
            return;
        }
        self.revision += 1;
        if self.persist(&entries).is_err() {
            self.new_session = true;
            self.memory.extend(entries);
            while self.memory.len() > MEMORY_LIMIT {
                self.memory.pop_front();
            }
        }
    }

    fn snapshot(&self) -> Snapshot {
        let mut snapshot = Snapshot {
            revision: self.revision,
            entries: Vec::new(),
            temporary: self.dir.is_none() || !self.memory.is_empty(),
            skipped: 0,
        };
        if let Some(dir) = &self.dir {
            for name in [PREVIOUS, ACTIVE] {
                if read_segment(&dir.join(name), &mut snapshot).is_err() {
                    snapshot.skipped += 1;
                }
            }
        }
        snapshot.entries.extend(self.memory.iter().cloned());
        snapshot.entries.sort_by_key(|entry| entry.time);
        snapshot
    }

    fn clear(&mut self) -> Result<(), String> {
        self.revision += 1;
        if let Some(dir) = &self.dir {
            for name in [PREVIOUS, ACTIVE] {
                remove(&dir.join(name)).map_err(|_| "部分日志无法删除，请检查存储权限后重试")?;
            }
        }
        self.memory.clear();
        Ok(())
    }
}

fn native_entry(level: Level, area: Area, message: &'static str, detail: String) -> Entry {
    Entry {
        time: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
        level,
        area,
        message: message.into(),
        detail,
    }
}

// Native events contain fixed messages and numeric or allowlisted context only.
// Never pass the raw error payload, URLs, request bodies or file paths here.
pub fn record(level: Level, area: Area, message: &'static str, detail: String) {
    if let Some(lock) = JOURNAL.get() {
        if let Ok(mut journal) = lock.lock() {
            journal.append(vec![native_entry(level, area, message, detail)]);
        }
    }
}

pub fn init(app: &tauri::App) {
    let dir = app.path().app_log_dir().ok().map(|p| p.join("diagnostics"));
    if JOURNAL.set(Mutex::new(Journal::new(dir))).is_err() {
        return;
    }
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(lock) = JOURNAL.get() {
            if let Ok(mut journal) = lock.try_lock() {
                let detail = info
                    .location()
                    .map(|loc| {
                        let module = Path::new(loc.file())
                            .file_name()
                            .and_then(|v| v.to_str())
                            .unwrap_or("rust");
                        format!("{module} · 行 {} · 列 {}", loc.line(), loc.column())
                    })
                    .unwrap_or_default();
                journal.append(vec![native_entry(
                    Level::Error,
                    Area::App,
                    "原生模块异常退出",
                    detail,
                )]);
            }
        }
        previous(info);
    }));
    record(
        Level::Info,
        Area::App,
        "原生服务启动",
        format!(
            "LumeMusic {} · {} · {}",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        ),
    );
}

async fn access<T: Send + 'static>(
    window: WebviewWindow,
    action: impl FnOnce(&mut Journal) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut journal = JOURNAL
            .get()
            .ok_or("日志服务尚未启动")?
            .lock()
            .map_err(|_| "日志服务不可用")?;
        action(&mut journal)
    })
    .await
    .map_err(|_| "日志操作失败")?
}

#[tauri::command]
pub async fn append_logs(window: WebviewWindow, entries: Vec<Entry>) -> Result<(), String> {
    if entries.len() > 64 || !entries.iter().all(Entry::valid) {
        return Err("日志数据无效".into());
    }
    access(window, move |journal| {
        journal.append(entries);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn read_logs(
    window: WebviewWindow,
    revision: Option<u64>,
) -> Result<Option<Snapshot>, String> {
    access(window, move |journal| {
        Ok((revision != Some(journal.revision)).then(|| journal.snapshot()))
    })
    .await
}

#[tauri::command]
pub async fn clear_logs(window: WebviewWindow) -> Result<(), String> {
    access(window, Journal::clear).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(label: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("lume-test-{label}-{stamp}-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        dir
    }

    #[test]
    fn rotates_persists_and_clears_only_owned_segments() {
        let dir = test_dir("rotation");
        let mut journal = Journal::new(Some(dir.clone()));
        fs::write(dir.join("export.txt"), b"retained").unwrap();
        for index in 0..28 {
            let entry = native_entry(
                Level::Info,
                Area::Playback,
                "播放",
                format!("{index} {}", "A".repeat(600)),
            );
            journal.append(vec![entry; 48]);
        }
        for name in [PREVIOUS, ACTIVE] {
            let size = fs::metadata(dir.join(name)).unwrap().len();
            assert!(size > 0 && size <= LIMIT as u64);
        }
        let mut reopened = Journal::new(Some(dir.clone()));
        let snapshot = reopened.snapshot();
        assert_eq!(snapshot.skipped, 0);
        assert!(!snapshot.temporary);
        assert!(snapshot.entries.len() < 28 * 48);
        assert!(snapshot.entries.last().unwrap().detail.starts_with("27 "));
        reopened.clear().unwrap();
        reopened.clear().unwrap();
        assert!(reopened.snapshot().entries.is_empty());
        assert_eq!(fs::read(dir.join("export.txt")).unwrap(), b"retained");
        fs::remove_file(dir.join("export.txt")).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn truncated_line_does_not_damage_next_session() {
        let dir = test_dir("truncated");
        fs::write(dir.join(ACTIVE), b"{invalid").unwrap();
        let mut journal = Journal::new(Some(dir.clone()));
        journal.append(vec![native_entry(
            Level::Warn,
            Area::App,
            "重新启动",
            String::new(),
        )]);
        let snapshot = journal.snapshot();
        assert_eq!(snapshot.skipped, 1);
        assert_eq!(snapshot.entries.len(), 1);
        assert_eq!(snapshot.entries[0].message, "重新启动");
        journal.clear().unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn missing_directory_uses_bounded_memory_and_rejects_multiline_rows() {
        let mut journal = Journal::new(None);
        let mut entry = native_entry(Level::Debug, Area::Network, "测试", String::new());
        assert!(entry.valid());
        journal.append(vec![entry.clone(); MEMORY_LIMIT + 30]);
        assert_eq!(journal.snapshot().entries.len(), MEMORY_LIMIT);
        assert!(journal.snapshot().temporary);
        entry.detail = "line\nsecond".to_owned();
        assert!(!entry.valid());
        journal.clear().unwrap();
        assert!(journal.snapshot().entries.is_empty());
    }
}
