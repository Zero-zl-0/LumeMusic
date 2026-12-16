use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::ipc::Channel;
#[cfg(desktop)]
use tauri::{AppHandle, State};
#[cfg(desktop)]
use tauri::WebviewWindow;
use tauri_plugin_http::reqwest::{redirect, Client, Response};
use tokio::io::AsyncWriteExt;

const REPOSITORY: &str = "Zero-zl-0/LumeMusic";
const RELEASE_URL: &str = "https://api.github.com/repos/Zero-zl-0/LumeMusic/releases/latest";
const LIMIT: u64 = 512 * 1024 * 1024;

#[derive(Deserialize, Clone)]
struct Asset {
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    browser_download_url: String,
}

#[derive(Deserialize)]
struct Release {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    published_at: String,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInfo {
    name: String,
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    current: String,
    latest: String,
    available: bool,
    notes: String,
    url: String,
    published_at: String,
    asset: Option<AssetInfo>,
    message: String,
}

#[derive(Serialize, Clone)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Downloaded {
    version: String,
    name: String,
    bytes: u64,
}

#[derive(Default)]
pub struct UpdateState {
    downloading: AtomicBool,
    ready: Mutex<Option<(String, PathBuf)>>,
}

#[cfg(desktop)]
fn owner(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    Ok(())
}

fn version(tag: &str) -> String {
    tag.trim().trim_start_matches(['v', 'V']).to_owned()
}

fn current_version() -> String {
    // Lets development builds exercise the update flow as an older version.
    #[cfg(debug_assertions)]
    if let Ok(value) = std::env::var("LUME_TEST_UPDATE_VERSION") {
        let cleaned = version(&value);
        if cleaned.contains('.')
            && cleaned
                .split('.')
                .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
        {
            return cleaned;
        }
    }
    env!("CARGO_PKG_VERSION").to_owned()
}

fn parts(value: &str) -> Vec<u64> {
    version(value)
        .split(['-', '+'])
        .next()
        .unwrap_or_default()
        .split('.')
        .map(|part| part.trim().parse().unwrap_or(0))
        .collect()
}

fn is_newer(latest: &str, current: &str) -> bool {
    let (a, b) = (parts(latest), parts(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (
            a.get(i).copied().unwrap_or(0),
            b.get(i).copied().unwrap_or(0),
        );
        if x != y {
            return x > y;
        }
    }
    false
}

fn installer(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with("-setup.exe") && lower.contains("x64")
}

fn pick_asset<'a>(assets: &'a [Asset], latest: &str) -> Option<&'a Asset> {
    if cfg!(target_os = "android") {
        let exact = format!("LumeMusic_{latest}_android.apk");
        return assets
            .iter()
            .find(|asset| asset.name == exact)
            .or_else(|| {
                assets.iter().find(|asset| {
                    let lower = asset.name.to_ascii_lowercase();
                    lower.ends_with(".apk") && lower.contains("android")
                })
            })
            .or_else(|| {
                assets
                    .iter()
                    .find(|asset| asset.name.to_ascii_lowercase().ends_with(".apk"))
            });
    }
    if !cfg!(windows) {
        return None;
    }
    let exact = format!("LumeMusic_{latest}_x64-setup.exe");
    assets
        .iter()
        .find(|asset| asset.name == exact)
        .or_else(|| assets.iter().find(|asset| installer(&asset.name)))
        .or_else(|| {
            assets
                .iter()
                .find(|asset| asset.name.to_ascii_lowercase().ends_with("setup.exe"))
        })
}

fn github_host(host: &str) -> bool {
    matches!(host, "github.com" | "api.github.com" | "githubusercontent.com")
        || host.ends_with(".githubusercontent.com")
}

// Release assets are only ever fetched from GitHub over HTTPS.
fn trusted(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|url| {
        url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && url.domain().is_some_and(github_host)
    })
}

fn client(proxy: bool) -> Result<Client, String> {
    let builder = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(12))
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 6 {
                attempt.error("重定向次数过多")
            } else if attempt.url().host_str().is_some_and(github_host) {
                attempt.follow()
            } else {
                attempt.error("重定向地址不受信任")
            }
        }))
        .user_agent(concat!("LumeMusic/", env!("CARGO_PKG_VERSION")));
    // Other app traffic bypasses proxies; GitHub downloads follow the system
    // proxy so they stay usable behind one, then fall back to a direct request.
    let builder = if proxy { builder } else { builder.no_proxy() };
    builder.build().map_err(|_| "网络初始化失败".to_string())
}

async fn attempt(url: &str, proxy: bool) -> Result<Response, String> {
    let client = client(proxy)?;
    tokio::time::timeout(Duration::from_secs(12), client.get(url).send())
        .await
        .map_err(|_| "连接 GitHub 超时".to_string())?
        .map_err(|_| "无法连接 GitHub".to_string())
}

async fn request(url: &str) -> Result<Response, String> {
    match attempt(url, true).await {
        Ok(response) => Ok(response),
        Err(error) => attempt(url, false).await.map_err(|_| error),
    }
}

fn package_name(asset: &str, latest: &str) -> String {
    let cleaned: String = asset
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c))
        .take(84)
        .collect();
    if cleaned.to_ascii_lowercase().ends_with(".exe") && cleaned.len() > 4 {
        cleaned
    } else {
        format!("LumeMusic-{latest}-setup.exe")
    }
}

async fn release() -> Result<Release, String> {
    let mut response = request(RELEASE_URL).await?;
    let status = response.status().as_u16();
    if status == 404 {
        return Err(format!("{REPOSITORY} 还没有发布任何版本"));
    }
    if matches!(status, 403 | 429) {
        return Err("GitHub 接口请求过于频繁，请稍后重试".into());
    }
    if status != 200 {
        return Err(format!("GitHub 返回 HTTP {status}"));
    }
    let mut body = Vec::new();
    while let Some(chunk) = tokio::time::timeout(Duration::from_secs(15), response.chunk())
        .await
        .map_err(|_| "读取版本信息超时".to_string())?
        .map_err(|_| "读取版本信息失败".to_string())?
    {
        if body.len() + chunk.len() > 1048576 {
            return Err("版本信息过大".into());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| "版本信息格式无法识别".into())
}

pub(crate) async fn check_info() -> Result<UpdateInfo, String> {
    let release = release().await?;
    let current = current_version();
    let latest = version(&release.tag_name);
    if latest.is_empty() || parts(&latest).is_empty() {
        return Err("版本标签无效".into());
    }
    let available = is_newer(&latest, &current);
    let asset = if available {
        pick_asset(&release.assets, &latest)
    } else {
        None
    };
    let message = if !available {
        String::new()
    } else if asset.is_none() {
        if cfg!(windows) {
            format!("v{latest} 还没有提供 Windows 安装包，请前往发布页下载")
        } else if cfg!(target_os = "android") {
            format!("v{latest} 还没有提供 Android 安装包，请前往发布页下载")
        } else {
            "当前系统暂不支持自动更新，请前往发布页下载".into()
        }
    } else {
        String::new()
    };
    Ok(UpdateInfo {
        current,
        latest,
        available,
        notes: release.body.chars().take(4000).collect(),
        url: if release.html_url.is_empty() {
            format!("https://github.com/{REPOSITORY}/releases")
        } else {
            release.html_url
        },
        published_at: release.published_at,
        asset: asset.map(|asset| AssetInfo {
            name: asset.name.clone(),
            size: asset.size,
        }),
        message,
    })
}

#[tauri::command]
#[cfg(desktop)]
pub async fn update_check(window: WebviewWindow) -> Result<UpdateInfo, String> {
    owner(&window)?;
    check_info().await
}

#[tauri::command]
#[cfg(desktop)]
pub async fn update_download(
    window: WebviewWindow,
    state: State<'_, UpdateState>,
    progress: Channel<Progress>,
) -> Result<Downloaded, String> {
    owner(&window)?;
    let dir = std::env::temp_dir().join("LumeMusic").join("update");
    download_managed(&state, &progress, dir).await
}

pub(crate) async fn download(
    state: &UpdateState,
    progress: &Channel<Progress>,
    dir: PathBuf,
) -> Result<Downloaded, String> {
    let release = release().await?;
    let latest = version(&release.tag_name);
    if !is_newer(&latest, &current_version()) {
        return Err("当前已是最新版本".into());
    }
    let asset = pick_asset(&release.assets, &latest)
        .ok_or_else(|| format!("v{latest} 没有提供适用于当前系统的安装包"))?
        .clone();
    if !trusted(&asset.browser_download_url) {
        return Err("安装包地址不可信".into());
    }
    if asset.size > LIMIT {
        return Err("安装包超过 512 MiB 限制".into());
    }
    let mut response = request(&asset.browser_download_url).await?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(format!("下载服务器返回 HTTP {status}"));
    }
    let total = response
        .content_length()
        .or_else(|| (asset.size > 0).then_some(asset.size));
    if total.is_some_and(|size| size > LIMIT) {
        return Err("安装包超过 512 MiB 限制".into());
    }
    fs::create_dir_all(&dir).map_err(|_| "无法创建更新目录")?;
    let name = package_name(&asset.name, &latest);
    let path = dir.join(&name);
    let _ = fs::remove_file(&path);
    let file = tokio::fs::File::create(&path)
        .await
        .map_err(|_| "无法写入更新目录，请检查磁盘空间")?;
    let mut out = tokio::io::BufWriter::with_capacity(128 * 1024, file);
    let report = |received: u64, total: Option<u64>| {
        progress
            .send(Progress { received, total })
            .map_err(|_| "更新窗口已关闭".to_string())
    };
    let outcome = {
        let report = &report;
        async {
            let mut received = 0u64;
            let mut last = Instant::now();
            report(0, total)?;
            loop {
                let chunk = match tokio::time::timeout(Duration::from_secs(30), response.chunk()).await
                {
                    Ok(Ok(Some(chunk))) => chunk,
                    Ok(Ok(None)) => break,
                    Ok(Err(_)) => return Err("下载中断，请重试".to_string()),
                    Err(_) => return Err("下载等待超时，请重试".to_string()),
                };
                received += chunk.len() as u64;
                if received > LIMIT {
                    return Err("安装包超过 512 MiB 限制".to_string());
                }
                out.write_all(&chunk)
                    .await
                    .map_err(|_| "写入安装包失败，请检查磁盘空间".to_string())?;
                if last.elapsed() >= Duration::from_millis(150) {
                    report(received, total)?;
                    last = Instant::now();
                }
            }
            out.flush()
                .await
                .map_err(|_| "写入安装包失败".to_string())?;
            out.get_ref()
                .sync_all()
                .await
                .map_err(|_| "保存安装包失败".to_string())?;
            Ok::<u64, String>(received)
        }
        .await
    };
    drop(out);
    let received = match outcome {
        Ok(received) => received,
        Err(error) => {
            let _ = fs::remove_file(&path);
            return Err(error);
        }
    };
    if received < 1024
        || total.is_some_and(|size| size != received)
        || (asset.size > 0 && asset.size != received)
    {
        let _ = fs::remove_file(&path);
        return Err("安装包不完整，请重试".into());
    }
    report(received, Some(received))?;
    *state.ready.lock().map_err(|_| "更新状态异常")? = Some((latest.clone(), path));
    Ok(Downloaded {
        version: latest,
        name,
        bytes: received,
    })
}

pub(crate) async fn download_managed(
    state: &UpdateState,
    progress: &Channel<Progress>,
    dir: PathBuf,
) -> Result<Downloaded, String> {
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err("更新安装包正在下载".into());
    }
    let result = download(state, progress, dir).await;
    state.downloading.store(false, Ordering::SeqCst);
    result
}

pub(crate) fn ready_path(state: &UpdateState) -> Result<PathBuf, String> {
    let ready = state
        .ready
        .lock()
        .map_err(|_| "更新状态异常")?
        .clone()
        .ok_or("请先下载更新安装包")?;
    let (_, path) = ready;
    if !path.is_file() {
        return Err("安装包已不存在，请重新下载".into());
    }
    Ok(path)
}

#[tauri::command]
#[cfg(desktop)]
pub async fn update_install(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<(), String> {
    owner(&window)?;
    let path = ready_path(&state)?;
    #[cfg(not(windows))]
    {
        let _ = app;
        return Err("当前系统暂不支持在线更新".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        std::process::Command::new(&path)
            .creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP)
            .spawn()
            .map_err(|_| "无法启动安装程序".to_string())?;
        // Give the installer time to start, then quit so it can replace the binary.
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(700)).await;
            app.exit(0);
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions() {
        assert!(is_newer("v0.2.10", "0.2.9"));
        assert!(is_newer("0.2.7", "0.2.6"));
        assert!(!is_newer("v0.2.6", "0.2.6"));
        assert!(!is_newer("0.2.5", "0.2.6"));
        assert!(!is_newer("0.2.7-beta", "0.2.7"));
        assert!(is_newer("1.0", "0.9.9"));
        assert_eq!(version("v0.2.7"), "0.2.7");
    }

    #[test]
    fn picks_windows_installer() {
        let assets = vec![
            Asset {
                name: "LumeMusic_0.2.7_x64-setup.exe".into(),
                size: 1,
                browser_download_url: "https://github.com/Zero-zl-0/LumeMusic/releases/download/v0.2.7/LumeMusic_0.2.7_x64-setup.exe".into(),
            },
            Asset {
                name: "LumeMusic-0.2.7-src.zip".into(),
                size: 1,
                browser_download_url: "https://github.com/Zero-zl-0/LumeMusic/releases/download/v0.2.7/LumeMusic-0.2.7-src.zip".into(),
            },
        ];
        assert_eq!(
            pick_asset(&assets, "0.2.7").map(|asset| asset.name.as_str()),
            Some("LumeMusic_0.2.7_x64-setup.exe")
        );
        assert!(pick_asset(&assets, "0.2.7").is_some_and(|asset| {
            trusted(&asset.browser_download_url)
        }));
        assert!(!trusted("http://github.com/Zero-zl-0/LumeMusic/releases/x.exe"));
        assert!(!trusted("https://github.com.evil.test/x.exe"));
    }
}
