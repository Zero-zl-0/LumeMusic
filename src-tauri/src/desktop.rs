use std::fs::OpenOptions;
use std::io::Write;
use tauri::{webview::NewWindowResponse, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Netease,
    Qq,
    Kugou,
    Kuwo,
}
impl Platform {
    fn site(
        self,
    ) -> (
        &'static str,
        &'static str,
        &'static str,
        &'static [&'static str],
    ) {
        match self {
            Self::Netease => (
                "netease",
                "网易云音乐",
                "https://music.163.com/#/my/m/music/playlist",
                &["music.163.com", "reg.163.com", "passport.163.com"],
            ),
            Self::Qq => (
                "qq",
                "QQ 音乐",
                "https://y.qq.com/n/ryqq/profile",
                &[
                    "y.qq.com",
                    "ptlogin2.qq.com",
                    "connect.qq.com",
                    "open.weixin.qq.com",
                ],
            ),
            Self::Kugou => (
                "kugou",
                "酷狗音乐",
                "https://www.kugou.com/",
                &[
                    "kugou.com",
                    "ptlogin2.qq.com",
                    "connect.qq.com",
                    "open.weixin.qq.com",
                ],
            ),
            Self::Kuwo => (
                "kuwo",
                "酷我音乐",
                "https://www.kuwo.cn/",
                &[
                    "kuwo.cn",
                    "ptlogin2.qq.com",
                    "connect.qq.com",
                    "open.weixin.qq.com",
                ],
            ),
        }
    }
    fn song(self, id: &str) -> Result<String, String> {
        if id.is_empty() || id.len() > 80 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("歌曲 ID 不受支持".into());
        }
        Ok(match self {
            Self::Netease => format!("https://music.163.com/#/song?id={id}"),
            Self::Qq => format!("https://y.qq.com/n/ryqq/songDetail/{id}"),
            Self::Kugou => format!("https://www.kugou.com/song/#hash={id}"),
            Self::Kuwo => format!("https://www.kuwo.cn/play_detail/{id}"),
        })
    }
    fn allows(self, u: &Url) -> bool {
        u.scheme() == "https"
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
            && u.domain().is_some_and(|h| {
                self.site()
                    .3
                    .iter()
                    .any(|d| h == *d || h.ends_with(&format!(".{d}")))
            })
    }
    fn label(self) -> String {
        format!("music-{}", self.site().0)
    }
}

fn owner(win: &WebviewWindow) -> Result<(), String> {
    if win.label() == "main" {
        Ok(())
    } else {
        Err("仅限播放器主窗口".into())
    }
}
#[tauri::command]
pub async fn open_platform(
    window: WebviewWindow,
    platform: Platform,
    song: Option<String>,
) -> Result<(), String> {
    owner(&window)?;
    let (key, name, home, _) = platform.site();
    let target = if let Some(id) = song {
        platform.song(&id)?
    } else {
        home.to_owned()
    };
    let url = Url::parse(&target).map_err(|e| e.to_string())?;
    let app = window.app_handle();
    let label = platform.label();
    let web = if let Some(existing) = app.get_webview_window(&label) {
        existing.navigate(url).map_err(|e| e.to_string())?;
        existing
    } else {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("platforms")
            .join(key);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
            .title(format!("{name} · LumeMusic"))
            .inner_size(1100., 760.)
            .min_inner_size(750., 500.)
            .data_directory(dir)
            .center()
            .on_navigation(move |u| platform.allows(u))
            .on_new_window(move |url, _| {
                if platform.allows(&url) {
                    NewWindowResponse::Allow
                } else {
                    NewWindowResponse::Deny
                }
            })
            .build()
            .map_err(|e| e.to_string())?
    };
    web.show()
        .and_then(|_| web.unminimize())
        .and_then(|_| web.set_focus())
        .map_err(|e| e.to_string())
}

// Only read playlist references from the visible library. No account credentials enter IPC.
#[tauri::command]
pub async fn platform_lists(
    window: WebviewWindow,
    platform: Platform,
) -> Result<Option<Vec<String>>, String> {
    owner(&window)?;
    let Some(view) = window.app_handle().get_webview_window(&platform.label()) else {
        return Ok(None);
    };
    let url = view.url().map_err(|e| e.to_string())?;
    if !platform.allows(&url) {
        return Ok(Some(vec![]));
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    let sender = std::sync::Mutex::new(Some(tx));
    view.eval_with_callback(include_str!("library.js"), move |data| {
        if let Ok(mut guard) = sender.lock() {
            if let Some(s) = guard.take() {
                let _ = s.send(data);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    let raw = tokio::time::timeout(std::time::Duration::from_secs(4), rx)
        .await
        .map_err(|_| "平台网页响应超时")?
        .map_err(|_| "平台窗口已关闭")?;
    if raw.len() > 65536 {
        return Err("歌单列表过长".into());
    }
    let ids: Vec<String> = serde_json::from_str(&raw).map_err(|_| "暂时无法读取当前页面")?;
    Ok(Some(
        ids.into_iter()
            .filter(|s| !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit()))
            .take(500)
            .collect(),
    ))
}

#[tauri::command]
pub async fn save_export(
    window: WebviewWindow,
    filename: String,
    content: String,
) -> Result<String, String> {
    owner(&window)?;
    if content.is_empty() || content.len() > 32 * 1024 * 1024 {
        return Err("导出内容为空或过大".into());
    }
    let dir = window
        .app_handle()
        .path()
        .download_dir()
        .map_err(|e| e.to_string())?;
    let name: String = filename
        .chars()
        .filter(|c| c.is_alphanumeric() || " _-".contains(*c))
        .take(72)
        .collect();
    for i in 0..1000 {
        let suffix = if i == 0 {
            String::new()
        } else {
            format!(" ({i})")
        };
        let path = dir.join(format!("LumeMusic-{name}{suffix}.txt"));
        let mut file = match OpenOptions::new().create_new(true).write(true).open(&path) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        };
        file.write_all(content.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        return Ok(path.display().to_string());
    }
    Err("下载目录中同名文件过多".into())
}
fn allowed_link(url: &str) -> Option<Url> {
    const AUTHOR_PATH: &str = "/Zero-zl-0";
    let target = Url::parse(url).ok()?;
    let allowed = target.scheme() == "https"
        && target.port().is_none()
        && target.username().is_empty()
        && target.password().is_none()
        && target.domain() == Some("github.com")
        && (target.path() == AUTHOR_PATH || target.path().starts_with(&format!("{AUTHOR_PATH}/")));
    allowed.then_some(target)
}

#[cfg(windows)]
fn open_url(url: &str) -> Result<(), String> {
    std::process::Command::new("rundll32.exe")
        .arg("url.dll,FileProtocolHandler")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "无法打开链接".into())
}
#[cfg(target_os = "macos")]
fn open_url(url: &str) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "无法打开链接".into())
}
#[cfg(all(not(windows), not(target_os = "macos")))]
fn open_url(url: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "无法打开链接".into())
}

// Only the project's GitHub pages may be opened from the in-app links.
#[tauri::command]
pub async fn open_link(window: WebviewWindow, url: String) -> Result<(), String> {
    owner(&window)?;
    let target = allowed_link(&url).ok_or("不支持打开该链接")?;
    open_url(target.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_opens_project_links() {
        assert!(allowed_link("https://github.com/Zero-zl-0").is_some());
        assert!(allowed_link("https://github.com/Zero-zl-0/LumeMusic").is_some());
        assert!(allowed_link("https://github.com/Zero-zl-0/LumeMusic/releases/tag/v0.2.7").is_some());
        for url in [
            "http://github.com/Zero-zl-0/LumeMusic",
            "https://github.com/other/LumeMusic",
            "https://github.com/Zero-zl-0.evil.test/LumeMusic",
            "https://github.com/Zero-zl-0@localhost/LumeMusic",
            "https://github.com.evil.io/Zero-zl-0/LumeMusic",
            "javascript:alert(1)",
            "file:///C:/Windows/System32/calc.exe",
        ] {
            assert!(allowed_link(url).is_none(), "{url}");
        }
    }
    #[test]
    fn isolated_sites() {
        let p = Platform::Qq;
        assert!(p.allows(&Url::parse(&p.song("01abc").unwrap()).unwrap()));
        for url in [
            "https://y.qq.com.evil.org/",
            "http://y.qq.com/",
            "https://y.qq.com@localhost/",
            "https://music.163.com/",
        ] {
            assert!(!p.allows(&Url::parse(url).unwrap()))
        }
        assert!(p.song("../").is_err());
    }
}
