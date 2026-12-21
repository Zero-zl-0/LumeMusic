use crate::downloads::{self, Downloads, Progress, Request, Saved};
use crate::platform::{allowed_link, Platform};
use crate::update::{self, UpdateState};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

const PLUGIN_IDENTIFIER: &str = "com.lumemusic.player";
static LOGIN_REQUEST: AtomicU64 = AtomicU64::new(0);
static DAILY_REQUEST: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_mobileextras);

fn open(app: &AppHandle, url: &str) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "无法打开链接".to_string())
}

pub struct MobileExtras {
    handle: PluginHandle<tauri::Wry>,
}

pub fn extras_plugin() -> TauriPlugin<tauri::Wry, ()> {
    Builder::<tauri::Wry, ()>::new("mobileextras")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "MobileExtrasPlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_mobileextras)?;
            app.manage(MobileExtras { handle });
            Ok(())
        })
        .build()
}

async fn call(extras: &MobileExtras, command: &str, payload: Value) -> Result<String, String> {
    let (limit, timeout) = if command == "audioCommand" {
        (
            if cfg!(target_os = "android") { 15 } else { 8 },
            "原生音频响应超时",
        )
    } else {
        (40, "平台网页响应超时")
    };
    tokio::time::timeout(
        Duration::from_secs(limit),
        extras
            .handle
            .run_mobile_plugin_async::<String>(command, payload),
    )
    .await
    .map_err(|_| timeout.to_string())?
    .map_err(|error| error.to_string())
}

async fn call_value(extras: &MobileExtras, command: &str, payload: Value) -> Result<Value, String> {
    tokio::time::timeout(
        Duration::from_secs(40),
        extras
            .handle
            .run_mobile_plugin_async::<Value>(command, payload),
    )
    .await
    .map_err(|_| "平台网页响应超时".to_string())?
    .map_err(|error| error.to_string())
}

fn platform_lock(platform: Platform) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<&'static str, Arc<tokio::sync::Mutex<()>>>>> =
        OnceLock::new();
    let locks = LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let key = platform.site().0;
    let mut map = locks.lock().unwrap_or_else(|error| error.into_inner());
    map.entry(key)
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone()
}

fn platform_context(
    platform: Platform,
) -> Result<(String, String, Vec<&'static str>, &'static str), String> {
    let (_, name, home, domains) = platform.site();
    let url = Url::parse(home).map_err(|error| error.to_string())?;
    let host = url.host_str().ok_or("平台网址无效")?.to_owned();
    Ok((home.to_owned(), host, domains.to_vec(), name))
}

// Android uses a native WebView overlay inside the main activity so the user can
// complete the official web login without leaving LumeMusic. Cookies remain in
// that WebView, and only the requested metadata is returned to the player.
#[tauri::command]
pub async fn open_platform(
    extras: State<'_, MobileExtras>,
    platform: Platform,
    song: Option<String>,
) -> Result<(), String> {
    let (home, host, domains, name) = platform_context(platform)?;
    let target = match song {
        Some(id) => platform.song(&id)?,
        None => home.clone(),
    };
    let lock = platform_lock(platform);
    let _guard = lock.lock().await;
    call_value(
        &extras,
        "openPlatform",
        json!({
            "platform": platform.site().0,
            "url": target,
            "title": format!("{name} · LumeMusic"),
            "home": home,
            "host": host,
            "domains": domains
        }),
    )
    .await
    .map(|_| ())
}

#[tauri::command]
pub async fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    let target = allowed_link(&url).ok_or("不支持打开该链接")?;
    open(&app, target.as_str())
}

#[tauri::command]
pub async fn platform_login(
    extras: State<'_, MobileExtras>,
    platform: Platform,
    restore: Option<bool>,
) -> Result<Value, String> {
    let (home, host, domains, name) = platform_context(platform)?;
    let lock = platform_lock(platform);
    let _guard = lock.lock().await;
    let request_id = format!("l{}", LOGIN_REQUEST.fetch_add(1, Ordering::Relaxed));
    let script = format!(
        "window.__lumeLoginRequest = {:?}; {}",
        request_id,
        include_str!("login.js")
    );
    let poll =
        "window.__lumeLogin && window.__lumeLogin.state === 'done' ? JSON.stringify(window.__lumeLogin) : ''"
            .to_owned();
    let text = call(
        &extras,
        "platformLogin",
        json!({
            "platform": platform.site().0,
            "home": home,
            "host": host,
            "domains": domains,
            "title": format!("{name} · LumeMusic"),
            "script": script,
            "poll": poll,
            "timeoutMs": 15000,
            "restore": restore.unwrap_or(false)
        }),
    )
    .await?;
    let result: Value = serde_json::from_str(&text).map_err(|_| "暂时无法确认平台登录状态")?;
    let logged = result
        .get("logged")
        .and_then(Value::as_bool)
        .ok_or("暂时无法确认平台登录状态")?;
    if !logged {
        return Ok(json!({ "logged": false }));
    }
    Ok(json!({
        "logged": true,
        "avatar": result.get("avatar").and_then(Value::as_str).filter(|value| value.len() <= 2048),
        "nickname": result.get("nickname").and_then(Value::as_str).filter(|value| value.len() <= 256),
        "account": result.get("account").and_then(Value::as_str).filter(|value| value.len() <= 128)
    }))
}

#[tauri::command]
pub async fn platform_lists(
    extras: State<'_, MobileExtras>,
    platform: Platform,
) -> Result<Option<Vec<String>>, String> {
    let lock = platform_lock(platform);
    let _guard = lock.lock().await;
    let text = call(
        &extras,
        "platformLists",
        json!({
            "platform": platform.site().0,
            "script": include_str!("library.js")
        }),
    )
    .await?;
    if text.trim() == "null" {
        return Ok(None);
    }
    let ids: Vec<String> = serde_json::from_str(&text).map_err(|_| "暂时无法读取当前页面")?;
    Ok(Some(
        ids.into_iter()
            .filter(|value| {
                !value.is_empty()
                    && value.len() <= 20
                    && value.bytes().all(|byte| byte.is_ascii_digit())
            })
            .take(500)
            .collect(),
    ))
}

#[tauri::command]
pub async fn platform_daily(
    extras: State<'_, MobileExtras>,
    platform: Platform,
    playlists: Option<bool>,
) -> Result<String, String> {
    match platform {
        Platform::Kugou | Platform::Kuwo if playlists != Some(true) => {
            return Err("该平台网页登录暂不支持账号每日推荐，请使用公开推荐歌单".into())
        }
        _ => {}
    }
    let (home, host, domains, name) = platform_context(platform)?;
    let lock = platform_lock(platform);
    let _guard = lock.lock().await;
    let request_id = format!("r{}", DAILY_REQUEST.fetch_add(1, Ordering::Relaxed));
    let script = format!(
        "window.__lumeDailyRequest = {:?}; window.__lumePlaylists = {}; {}",
        request_id,
        playlists.unwrap_or(false),
        include_str!("daily.js")
    );
    let poll = format!(
        "(() => {{ const v = window.__lumeDaily?.[{}]; return v && v.state === 'done' ? JSON.stringify(v) : '' }})()",
        serde_json::to_string(&request_id).unwrap_or_else(|_| "\"\"".to_owned())
    );
    let text = call(
        &extras,
        "platformDaily",
        json!({
            "platform": platform.site().0,
            "home": home,
            "host": host,
            "domains": domains,
            "title": format!("{name} · LumeMusic"),
            "script": script,
            "poll": poll,
            "timeoutMs": 25000
        }),
    )
    .await?;
    let result: Value = serde_json::from_str(&text).map_err(|_| "读取平台每日推荐失败")?;
    if result.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(result
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("读取平台每日推荐失败")
            .to_string());
    }
    let songs = result
        .get("songs")
        .cloned()
        .unwrap_or(Value::Null);
    let empty = songs.as_array().map_or(true, |items| items.is_empty());
    if empty && playlists != Some(true) {
        return Err("平台没有返回每日推荐歌曲".into());
    }
    Ok(songs.to_string())
}

#[tauri::command]
pub async fn download_audio(
    app: AppHandle,
    state: State<'_, Downloads>,
    extras: State<'_, MobileExtras>,
    request: Request,
    progress: Channel<Progress>,
) -> Result<Saved, String> {
    let dir = downloads::mobile_destination(&app)?;
    let saved = downloads::perform(&state, dir.clone(), request, progress).await?;
    let path = dir.join(&saved.filename);
    call(
        &extras,
        "publishFile",
        json!({
            "path": path.to_string_lossy(),
            "name": saved.filename,
            "mime": "audio/*"
        }),
    )
    .await
    .map_err(|error| format!("下载完成但保存到下载目录失败：{error}"))?;
    let _ = std::fs::remove_file(&path);
    Ok(saved)
}

#[tauri::command]
pub async fn cancel_download(state: State<'_, Downloads>, id: String) -> Result<(), String> {
    downloads::cancel(&state, &id);
    Ok(())
}

#[tauri::command]
pub async fn download_directory(
    extras: State<'_, MobileExtras>,
    open: bool,
) -> Result<String, String> {
    if open {
        call_value(&extras, "openDownloads", json!({})).await?;
    }
    #[cfg(target_os = "ios")]
    let label = "文件 App / LumeMusic";
    #[cfg(not(target_os = "ios"))]
    let label = "系统下载目录 / LumeMusic";
    Ok(label.into())
}

fn sanitize_filename(value: &str) -> String {
    let name: String = value
        .chars()
        .filter(|character| character.is_alphanumeric() || " _-".contains(*character))
        .take(72)
        .collect();
    let trimmed = name.trim_matches(['.', ' ']);
    if trimmed.is_empty() {
        "LumeMusic".into()
    } else {
        trimmed.to_owned()
    }
}

#[tauri::command]
pub async fn save_export(
    app: AppHandle,
    extras: State<'_, MobileExtras>,
    filename: String,
    content: String,
) -> Result<String, String> {
    if content.is_empty() || content.len() > 32 * 1024 * 1024 {
        return Err("导出内容为空或过大".into());
    }
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|_| "未找到缓存目录".to_string())?
        .join("exports");
    std::fs::create_dir_all(&dir).map_err(|_| "无法写入导出文件")?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let temp = dir.join(format!("export-{stamp}.txt"));
    let name = format!("LumeMusic-{}.txt", sanitize_filename(&filename));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp)
        .map_err(|_| "无法写入导出文件")?;
    if file.write_all(content.as_bytes()).and_then(|_| file.sync_all()).is_err() {
        drop(file);
        let _ = std::fs::remove_file(&temp);
        return Err("无法写入导出文件".into());
    }
    drop(file);
    let result = call(
        &extras,
        "publishFile",
        json!({
            "path": temp.to_string_lossy(),
            "name": name,
            "mime": "text/plain"
        }),
    )
    .await
    .map_err(|error| format!("保存导出文件失败：{error}"));
    let _ = std::fs::remove_file(&temp);
    result
}

#[tauri::command]
pub async fn update_check(source: Option<String>) -> Result<update::UpdateInfo, String> {
    update::check_info(update::Source::parse(source.as_deref())).await
}

#[tauri::command]
pub async fn update_download(
    app: AppHandle,
    state: State<'_, UpdateState>,
    progress: Channel<update::Progress>,
    source: Option<String>,
) -> Result<update::Downloaded, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|_| "未找到缓存目录".to_string())?
        .join("update");
    update::download_managed(&state, &progress, dir, update::Source::parse(source.as_deref())).await
}

#[tauri::command]
pub async fn update_install(
    extras: State<'_, MobileExtras>,
    state: State<'_, UpdateState>,
) -> Result<String, String> {
    let path: PathBuf = update::ready_path(&state)?;
    #[cfg(target_os = "ios")]
    {
        // iOS cannot install an IPA by itself. Save the downloaded package to
        // the Files app so the user can sign it with their own tool.
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "LumeMusic-update.ipa".into());
        let saved = call(
            &extras,
            "publishFile",
            json!({
                "path": path.to_string_lossy(),
                "name": name,
                "mime": "application/octet-stream"
            }),
        )
        .await
        .map_err(|error| format!("保存 IPA 失败：{error}"))?;
        let _ = std::fs::remove_file(&path);
        Ok(saved)
    }
    #[cfg(not(target_os = "ios"))]
    {
        call_value(
            &extras,
            "installApk",
            json!({ "path": path.to_string_lossy() }),
        )
        .await?;
        Ok(String::new())
    }
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioCommand {
    action: String,
    id: String,
    after: Option<String>,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    expected: Option<f64>,
    preview: Option<bool>,
    position: Option<f64>,
    volume: Option<f64>,
    fade: Option<f64>,
    looping: Option<bool>,
    track_json: Option<String>,
    #[cfg(target_os = "android")]
    #[serde(skip_serializing)]
    whole: Option<bool>,
    #[serde(skip_serializing)]
    url: Option<String>,
    #[serde(skip_serializing)]
    chunk: Option<String>,
    #[serde(skip_serializing)]
    offset: Option<u64>,
}

// Only Rust creates temporary paths. The native decoder retains its own
// file descriptor (Android) or mapped data (iOS) after preparation.
#[tauri::command]
pub async fn mobile_audio(
    window: tauri::WebviewWindow,
    extras: State<'_, MobileExtras>,
    requests: State<'_, crate::http_proxy::Requests>,
    mut command: AudioCommand,
) -> Result<Value, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use tokio::io::AsyncWriteExt;

    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    if command.id.len() != 32 || !command.id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("音频标识无效".into());
    }
    if command
        .track_json
        .as_ref()
        .is_some_and(|s| s.len() > 6_000_000)
    {
        return Err("播放信息过大".into());
    }
    if !matches!(command.action.as_str(), "append" | "prepare" | "release") {
        let result = call(&extras, "audioCommand", json!(&command)).await?;
        return serde_json::from_str(&result).map_err(|_| "原生音频状态格式异常".into());
    }
    #[cfg(target_os = "android")]
    let cache_dir = window.path().app_cache_dir();
    #[cfg(target_os = "android")]
    if command.action == "prepare" && command.whole != Some(true) {
        if let Some(url) = command.url.take() {
            use crate::playback::android;
            let size = requests
                .run(
                    Some(command.id.clone()),
                    android::open(&command.id, url, cache_dir.as_deref().ok()),
                )
                .await?;
            let mut payload = json!(&command);
            payload["size"] = json!(size);
            let result = call(&extras, "audioCommand", payload).await;
            if result.is_err() {
                android::close(&command.id);
            }
            return result.map(|_| Value::Null);
        }
    }
    #[cfg(target_os = "android")]
    let dir = cache_dir.map_err(|_| "无法打开音频缓存")?;
    #[cfg(target_os = "ios")]
    let dir = std::env::temp_dir();
    let path = dir.join(format!("lume-audio-{}", command.id));
    if command.action == "append" {
        let offset = command.offset.ok_or("缺少音频位置")?;
        let chunk = command
            .chunk
            .take()
            .filter(|s| s.len() <= 524288)
            .ok_or("音频片段过大")?;
        let bytes = STANDARD.decode(chunk).map_err(|_| "音频片段无效")?;
        if bytes.is_empty() || offset.saturating_add(bytes.len() as u64) > 512 * 1024 * 1024 {
            return Err("本地音频超出大小限制".into());
        }
        let mut file = tokio::fs::OpenOptions::new()
            .create_new(offset == 0)
            .append(true)
            .open(&path)
            .await
            .map_err(|_| "无法暂存本地音频")?;
        if file.metadata().await.map_err(|_| "读取音频长度失败")?.len() != offset {
            return Err("音频片段顺序错误".into());
        }
        file.write_all(&bytes).await.map_err(|_| "写入音频失败")?;
        file.flush().await.map_err(|_| "写入音频失败")?;
        return Ok(Value::Null);
    }
    let mut payload = json!(&command);
    if command.action == "prepare" {
        if let Some(url) = command.url.take() {
            let bytes = requests
                .run(
                    Some(command.id.clone()),
                    crate::http_proxy::read_media(url, false, Some(30000)),
                )
                .await?;
            tokio::fs::write(&path, bytes)
                .await
                .map_err(|_| "无法暂存在线音频")?;
        }
        payload["path"] = json!(path.to_string_lossy());
    }
    let result = call(&extras, "audioCommand", payload).await;
    if matches!(command.action.as_str(), "prepare" | "release") {
        let _ = tokio::fs::remove_file(path).await;
    }
    serde_json::from_str(&result?).map_err(|_| "原生音频状态格式异常".to_string())
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackDetails {
    track_id: String,
    album: String,
    elapsed: f64,
    duration: f64,
    rate: f64,
    artwork: Option<String>,
}

#[tauri::command]
pub async fn open_playback_settings(extras: State<'_, MobileExtras>) -> Result<(), String> {
    if !cfg!(target_os = "android") {
        return Err("仅支持 Android".into());
    }
    call_value(&extras, "openPlaybackSettings", json!({}))
        .await
        .map(|_| ())
}

#[tauri::command]
pub async fn playback_state(
    extras: State<'_, MobileExtras>,
    playing: bool,
    title: String,
    artist: String,
    details: Option<PlaybackDetails>,
) -> Result<(), String> {
    let mut payload = json!({
        "playing": playing,
        "title": title.chars().take(180).collect::<String>(),
        "artist": artist.chars().take(180).collect::<String>()
    });
    if let Some(mut info) = details {
        if info.duration <= 0.0 || info.rate <= 0.0 || info.track_id.len() > 2048 {
            return Err("无效的播放信息".into());
        }
        info.elapsed = info.elapsed.clamp(0.0, info.duration);
        info.album = info.album.chars().take(180).collect();
        info.artwork = info.artwork.filter(|data| data.len() <= 512 * 1024);
        payload["details"] = json!(info);
    }
    call_value(&extras, "playbackState", payload)
        .await
        .map(|_| ())
}

#[tauri::command]
pub async fn lyric_state(extras: State<'_, MobileExtras>, text: String) -> Result<(), String> {
    call_value(
        &extras,
        "lyricState",
        json!({ "text": text.chars().take(180).collect::<String>() }),
    )
    .await
    .map(|_| ())
}
