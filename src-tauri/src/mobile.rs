use crate::platform::{allowed_link, Platform};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

fn open(app: &AppHandle, url: &str) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "无法打开链接".to_string())
}

// Android has no platform webview windows; open the official page in the
// system browser so member-only songs can still be played there.
#[tauri::command]
pub async fn open_platform(
    app: AppHandle,
    platform: Platform,
    song: Option<String>,
) -> Result<(), String> {
    let (_, _, home, _) = platform.site();
    let target = match song {
        Some(id) => platform.song(&id)?,
        None => home.to_owned(),
    };
    open(&app, &target)
}

#[tauri::command]
pub async fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    let target = allowed_link(&url).ok_or("不支持打开该链接")?;
    open(&app, target.as_str())
}
