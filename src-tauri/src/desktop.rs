use crate::platform::{allowed_link, Platform};
use std::fs::OpenOptions;
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{webview::NewWindowResponse, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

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

static DAILY_REQUEST: AtomicU64 = AtomicU64::new(0);
static LOGIN_REQUEST: AtomicU64 = AtomicU64::new(0);

async fn eval_json(window: &WebviewWindow, script: &str) -> Option<serde_json::Value> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let sender = std::sync::Mutex::new(Some(tx));
    window
        .eval_with_callback(script, move |data| {
            if let Ok(mut guard) = sender.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(data);
                }
            }
        })
        .ok()?;
    let raw = tokio::time::timeout(Duration::from_secs(2), rx)
        .await
        .ok()?
        .ok()?;
    serde_json::from_str(&raw).ok()
}

async fn wait_daily_page(
    web: &WebviewWindow,
    expected_host: &str,
    old_host: Option<&str>,
    navigated: bool,
) -> Result<(), String> {
    let start = Instant::now();
    loop {
        if let Some(value) = eval_json(
            web,
            "JSON.stringify({ready:document.readyState,host:location.hostname})",
        )
        .await
        {
            if let Some(text) = value.as_str() {
                if let Ok(state) = serde_json::from_str::<serde_json::Value>(text) {
                    let ready =
                        state.get("ready").and_then(|v| v.as_str()) == Some("complete");
                    let host = state.get("host").and_then(|v| v.as_str()).unwrap_or("");
                    let settled = if navigated {
                        match old_host {
                            Some(old) => host == expected_host || host != old,
                            None => !host.is_empty(),
                        }
                    } else {
                        host == expected_host
                    };
                    if ready && settled {
                        return Ok(());
                    }
                }
            }
        }
        if start.elapsed() >= Duration::from_secs(15) {
            return Err("平台网页加载超时，请检查网络后重试".into());
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

// Fetch account-specific daily recommendations inside the platform's own
// WebView. Cookies stay in that WebView; only song metadata returns to IPC.
#[tauri::command]
pub async fn platform_daily(window: WebviewWindow, platform: Platform) -> Result<String, String> {
    owner(&window)?;
    let expected_host = match platform {
        Platform::Netease => "music.163.com",
        Platform::Qq => "y.qq.com",
        Platform::Kugou | Platform::Kuwo => {
            return Err("该平台网页登录暂不支持账号每日推荐，请使用公开推荐歌单".into())
        }
    };
    let app = window.app_handle();
    let label = platform.label();
    let (key, name, home, _) = platform.site();
    let (web, old_host, navigated) = if let Some(existing) = app.get_webview_window(&label) {
        let old_host = existing
            .url()
            .ok()
            .and_then(|url| url.host_str().map(str::to_string));
        if old_host.as_deref() == Some(expected_host) {
            (existing, old_host, false)
        } else {
            let url = Url::parse(home).map_err(|e| e.to_string())?;
            existing.navigate(url).map_err(|e| e.to_string())?;
            (existing, old_host, true)
        }
    } else {
        let url = Url::parse(home).map_err(|e| e.to_string())?;
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("platforms")
            .join(key);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let web = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
            .title(format!("{name} · LumeMusic"))
            .inner_size(1100., 760.)
            .min_inner_size(750., 500.)
            .data_directory(dir)
            .center()
            .visible(false)
            .on_navigation(move |u| platform.allows(u))
            .on_new_window(move |url, _| {
                if platform.allows(&url) {
                    NewWindowResponse::Allow
                } else {
                    NewWindowResponse::Deny
                }
            })
            .build()
            .map_err(|e| e.to_string())?;
        (web, None, true)
    };
    if navigated {
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    wait_daily_page(&web, expected_host, old_host.as_deref(), navigated).await?;
    let request_id = format!("r{}", DAILY_REQUEST.fetch_add(1, Ordering::Relaxed));
    web.eval(format!(
        "window.__lumeDailyRequest = {:?};",
        request_id
    ))
    .map_err(|e| e.to_string())?;
    web.eval(include_str!("daily.js"))
        .map_err(|e| e.to_string())?;
    let start = Instant::now();
    loop {
        if let Some(value) = eval_json(
            &web,
            "window.__lumeDaily ? JSON.stringify(window.__lumeDaily) : ''",
        )
        .await
        {
            if let Some(text) = value.as_str() {
                if !text.is_empty() {
                    if let Ok(result) = serde_json::from_str::<serde_json::Value>(text) {
                        let id_ok = result.get("id").and_then(|v| v.as_str())
                            == Some(request_id.as_str());
                        let done = result.get("state").and_then(|v| v.as_str()) == Some("done");
                        if id_ok && done {
                            if result.get("ok").and_then(|v| v.as_bool()) != Some(true) {
                                return Err(result
                                    .get("error")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("读取平台每日推荐失败")
                                    .to_string());
                            }
                            let songs = result
                                .get("songs")
                                .cloned()
                                .unwrap_or(serde_json::Value::Null);
                            let empty = songs.as_array().map_or(true, |items| items.is_empty());
                            if empty {
                                return Err("平台没有返回每日推荐歌曲".into());
                            }
                            return Ok(songs.to_string());
                        }
                    }
                }
            }
        }
        if start.elapsed() >= Duration::from_secs(25) {
            return Err("读取平台每日推荐超时，请检查登录状态后重试".into());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

// Read-only login-state probe for the account page; this never returns cookies.
#[tauri::command]
pub async fn platform_login(window: WebviewWindow, platform: Platform) -> Result<bool, String> {
    owner(&window)?;
    let Some(web) = window.app_handle().get_webview_window(&platform.label()) else {
        return Ok(false);
    };
    let (_, name, _, _) = platform.site();
    let request_id = format!("l{}", LOGIN_REQUEST.fetch_add(1, Ordering::Relaxed));
    if web
        .eval(format!("window.__lumeLoginRequest = {:?};", request_id))
        .is_err()
    {
        return Ok(false);
    }
    if web.eval(include_str!("login.js")).is_err() {
        return Ok(false);
    }
    let start = Instant::now();
    loop {
        if let Some(value) = eval_json(
            &web,
            "window.__lumeLogin ? JSON.stringify(window.__lumeLogin) : ''",
        )
        .await
        {
            if let Some(text) = value.as_str() {
                if !text.is_empty() {
                    if let Ok(result) = serde_json::from_str::<serde_json::Value>(text) {
                        let id_ok = result.get("id").and_then(|v| v.as_str())
                            == Some(request_id.as_str());
                        let done = result.get("state").and_then(|v| v.as_str()) == Some("done");
                        if id_ok && done {
                            let logged = result
                                .get("logged")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false);
                            let title = if logged {
                                format!("{name} · 已登录 · LumeMusic")
                            } else {
                                format!("{name} · 请登录 · LumeMusic")
                            };
                            let _ = web.set_title(&title);
                            return Ok(logged);
                        }
                    }
                }
            }
        }
        if start.elapsed() >= Duration::from_secs(4) {
            return Ok(false);
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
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
