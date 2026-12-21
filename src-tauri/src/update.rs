use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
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
use tauri::WebviewWindow;
#[cfg(desktop)]
use tauri::{AppHandle, State};
use tauri_plugin_http::reqwest::{redirect, Client, Response};
use tokio::io::AsyncWriteExt;
use tokio::task::JoinSet;

const REPOSITORY: &str = "Zero-zl-0/LumeMusic";
const RELEASE_URL: &str = "https://api.github.com/repos/Zero-zl-0/LumeMusic/releases/latest";
const LIMIT: u64 = 512 * 1024 * 1024;
// Third-party GitHub accelerators. Each one takes the full original URL as its
// path, the format used by gh-proxy deployments
// (https://gh-proxy.com/https://github.com/...). Mirror requests are raced in
// parallel and the official GitHub host remains the fallback.
const MIRRORS: &[&str] = &[
    "https://gh-proxy.com/",
    "https://gh-proxy.org/",
    "https://ghfast.top/",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Source {
    Github,
    Mirror,
}
impl Source {
    pub(crate) fn parse(value: Option<&str>) -> Self {
        match value
            .map(|value| value.trim().to_ascii_lowercase())
            .as_deref()
        {
            Some("mirror") => Self::Mirror,
            _ => Self::Github,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Target {
    Windows,
    Android,
    Ios,
    Other,
}
impl Target {
    fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else if cfg!(target_os = "android") {
            Self::Android
        } else if cfg!(target_os = "ios") {
            Self::Ios
        } else {
            Self::Other
        }
    }
    fn extension(self) -> Option<&'static str> {
        match self {
            Self::Windows => Some(".exe"),
            Self::Android => Some(".apk"),
            Self::Ios => Some(".ipa"),
            Self::Other => None,
        }
    }
    fn default_name(self, latest: &str) -> String {
        match self {
            Self::Windows => format!("LumeMusic-{latest}-setup.exe"),
            Self::Android => format!("LumeMusic-{latest}-android.apk"),
            Self::Ios => format!("LumeMusic-{latest}-ios.ipa"),
            Self::Other => format!("LumeMusic-{latest}"),
        }
    }
}

#[derive(Deserialize, Clone)]
struct Asset {
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    browser_download_url: String,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Deserialize)]
struct Release {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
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

fn pick_asset_for<'a>(assets: &'a [Asset], latest: &str, target: Target) -> Option<&'a Asset> {
    match target {
        Target::Android => {
            let exact = format!("LumeMusic_{latest}_android.apk");
            assets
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
                })
        }
        Target::Ios => {
            let exact = format!("LumeMusic_{latest}_ios.ipa");
            assets
                .iter()
                .find(|asset| asset.name == exact)
                .or_else(|| {
                    assets.iter().find(|asset| {
                        let lower = asset.name.to_ascii_lowercase();
                        lower.ends_with(".ipa") && lower.contains("ios")
                    })
                })
                .or_else(|| {
                    assets
                        .iter()
                        .find(|asset| asset.name.to_ascii_lowercase().ends_with(".ipa"))
                })
        }
        Target::Windows => {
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
        Target::Other => None,
    }
}

fn github_host(host: &str) -> bool {
    matches!(host, "github.com" | "api.github.com" | "githubusercontent.com")
        || host.ends_with(".githubusercontent.com")
}

// Release metadata and assets are only ever fetched from our GitHub repository
// over HTTPS. Mirror URLs are built from these trusted URLs by prefixing a
// known accelerator host.
fn trusted(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|url| {
        url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && url.host_str() == Some("github.com")
            && url
                .path()
                .starts_with("/Zero-zl-0/LumeMusic/releases/download/")
    })
}

fn via_mirror(mirror: &str, url: &str) -> String {
    format!("{}/{}", mirror.trim_end_matches('/'), url)
}

fn mirror_release_candidates() -> Vec<(String, bool)> {
    MIRRORS
        .iter()
        .map(|mirror| (via_mirror(mirror, RELEASE_URL), true))
        .collect()
}

fn mirror_asset_candidates(url: &str) -> Vec<(String, bool)> {
    MIRRORS
        .iter()
        .map(|mirror| (via_mirror(mirror, url), true))
        .collect()
}

fn client(proxy: bool, mirror: bool) -> Result<Client, String> {
    let builder = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(12))
        .redirect(redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= 8 {
                attempt.error("重定向次数过多")
            } else if mirror || attempt.url().host_str().is_some_and(github_host) {
                // Accelerators may hand the request over to their own CDN hosts.
                attempt.follow()
            } else {
                attempt.error("重定向地址不受信任")
            }
        }))
        .user_agent(concat!("LumeMusic/", env!("CARGO_PKG_VERSION")));
    // Other app traffic bypasses proxies; update requests follow the system
    // proxy so they stay usable behind one, then fall back to a direct request.
    let builder = if proxy { builder } else { builder.no_proxy() };
    builder.build().map_err(|_| "网络初始化失败".to_string())
}

async fn attempt(url: &str, proxy: bool, mirror: bool) -> Result<Response, String> {
    let client = client(proxy, mirror)?;
    tokio::time::timeout(Duration::from_secs(12), client.get(url).send())
        .await
        .map_err(|_| {
            if mirror {
                "连接更新服务器超时"
            } else {
                "连接 GitHub 超时"
            }
            .to_string()
        })?
        .map_err(|_| {
            if mirror {
                "无法连接更新服务器"
            } else {
                "无法连接 GitHub"
            }
            .to_string()
        })
}

async fn request(url: &str, mirror: bool) -> Result<Response, String> {
    match attempt(url, true, mirror).await {
        Ok(response) => Ok(response),
        Err(error) => attempt(url, false, mirror).await.map_err(|_| error),
    }
}

fn package_name(asset: &str, latest: &str, target: Target) -> String {
    let cleaned: String = asset
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c))
        .take(90)
        .collect();
    let trimmed = cleaned.trim_start_matches(['.', '-', '_']);
    match target.extension() {
        Some(extension)
            if trimmed.len() > extension.len()
                && trimmed.to_ascii_lowercase().ends_with(extension) =>
        {
            trimmed.to_owned()
        }
        _ => target.default_name(latest),
    }
}

fn expected_digest(asset: &Asset) -> Option<String> {
    let value = asset.digest.as_deref()?.trim();
    let hex = value.strip_prefix("sha256:")?;
    (hex.len() == 64 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| hex.to_ascii_lowercase())
}

fn hex_digest(hasher: Sha256) -> String {
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

async fn fetch_release(url: &str, mirror: bool) -> Result<Release, String> {
    let mut response = request(url, mirror).await?;
    let status = response.status().as_u16();
    if status == 404 {
        return Err(format!("{REPOSITORY} 还没有发布任何版本"));
    }
    if matches!(status, 403 | 429) {
        return Err("GitHub 接口请求过于频繁，请稍后重试".into());
    }
    if status != 200 {
        return Err(format!("更新服务器返回 HTTP {status}"));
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

fn network_error(message: &str) -> bool {
    ["无法连接", "超时", "读取版本信息失败"]
        .iter()
        .any(|needle| message.contains(needle))
}

// When every source fails, keep a concrete protocol/parse error if there is one
// instead of replacing it with a generic connectivity message.
fn race_error(errors: Vec<String>, fallback: &str) -> String {
    errors
        .iter()
        .find(|error| !network_error(error))
        .cloned()
        .or_else(|| errors.into_iter().next())
        .unwrap_or_else(|| fallback.to_owned())
}

async fn first_ok<T: Send + 'static>(
    mut set: JoinSet<Result<T, String>>,
    fallback: &str,
) -> Result<T, String> {
    let mut errors = Vec::new();
    while let Some(joined) = set.join_next().await {
        match joined {
            Ok(Ok(value)) => {
                set.abort_all();
                return Ok(value);
            }
            Ok(Err(error)) => errors.push(error),
            Err(_) => {}
        }
    }
    Err(race_error(errors, fallback))
}

async fn race_release(candidates: Vec<(String, bool)>) -> Result<Release, String> {
    let mut set = JoinSet::new();
    for (url, mirror) in candidates {
        set.spawn(async move { fetch_release(&url, mirror).await });
    }
    first_ok(set, "无法连接更新服务器").await
}

fn merge_errors(mirror: String, official: String) -> String {
    if !network_error(&mirror) {
        return mirror;
    }
    if !network_error(&official) {
        return official;
    }
    "无法连接 GitHub 镜像源或官方源，请检查网络后重试".into()
}

// Mirror sources are tried first and the official GitHub host is only used
// when every mirror fails.
async fn release(source: Source) -> Result<Release, String> {
    if source == Source::Github {
        return fetch_release(RELEASE_URL, false).await;
    }
    match race_release(mirror_release_candidates()).await {
        Ok(release) => Ok(release),
        Err(mirror_error) => fetch_release(RELEASE_URL, false)
            .await
            .map_err(|official_error| merge_errors(mirror_error, official_error)),
    }
}

async fn fetch_asset(url: &str, mirror: bool) -> Result<Response, String> {
    let response = request(url, mirror).await?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(format!("下载服务器返回 HTTP {status}"));
    }
    Ok(response)
}

async fn race_asset(candidates: Vec<(String, bool)>) -> Result<Response, String> {
    let mut set = JoinSet::new();
    for (url, mirror) in candidates {
        set.spawn(async move { fetch_asset(&url, mirror).await });
    }
    first_ok(set, "无法连接下载服务器").await
}

async fn open_asset(url: &str, source: Source) -> Result<Response, String> {
    if source == Source::Github {
        return fetch_asset(url, false).await;
    }
    match race_asset(mirror_asset_candidates(url)).await {
        Ok(response) => Ok(response),
        Err(mirror_error) => fetch_asset(url, false)
            .await
            .map_err(|official_error| merge_errors(mirror_error, official_error)),
    }
}

pub(crate) async fn check_info(source: Source) -> Result<UpdateInfo, String> {
    let release = release(source).await?;
    let current = current_version();
    let latest = version(&release.tag_name);
    if latest.is_empty() || parts(&latest).is_empty() {
        return Err("版本标签无效".into());
    }
    let available = is_newer(&latest, &current);
    let target = Target::current();
    let asset = if available {
        pick_asset_for(&release.assets, &latest, target)
    } else {
        None
    };
    let message = if !available {
        String::new()
    } else if asset.is_none() {
        match target {
            Target::Windows => format!("v{latest} 还没有提供 Windows 安装包，请前往发布页下载"),
            Target::Android => format!("v{latest} 还没有提供 Android 安装包，请前往发布页下载"),
            Target::Ios => format!("v{latest} 还没有提供 iOS 安装包，请前往发布页下载"),
            Target::Other => "当前系统暂不支持自动更新，请前往发布页下载".into(),
        }
    } else {
        String::new()
    };
    Ok(UpdateInfo {
        current,
        latest,
        available,
        notes: release.body.unwrap_or_default().chars().take(65_536).collect(),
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
pub async fn update_check(
    window: WebviewWindow,
    source: Option<String>,
) -> Result<UpdateInfo, String> {
    owner(&window)?;
    check_info(Source::parse(source.as_deref())).await
}

#[tauri::command]
#[cfg(desktop)]
pub async fn update_download(
    window: WebviewWindow,
    state: State<'_, UpdateState>,
    progress: Channel<Progress>,
    source: Option<String>,
) -> Result<Downloaded, String> {
    owner(&window)?;
    let dir = std::env::temp_dir().join("LumeMusic").join("update");
    download_managed(&state, &progress, dir, Source::parse(source.as_deref())).await
}

pub(crate) async fn download(
    state: &UpdateState,
    progress: &Channel<Progress>,
    dir: PathBuf,
    source: Source,
) -> Result<Downloaded, String> {
    let release = release(source).await?;
    let latest = version(&release.tag_name);
    if !is_newer(&latest, &current_version()) {
        return Err("当前已是最新版本".into());
    }
    let target = Target::current();
    let asset = pick_asset_for(&release.assets, &latest, target)
        .ok_or_else(|| format!("v{latest} 没有提供适用于当前系统的安装包"))?
        .clone();
    if !trusted(&asset.browser_download_url) {
        return Err("安装包地址不可信".into());
    }
    if asset.size > LIMIT {
        return Err("安装包超过 512 MiB 限制".into());
    }
    let mut response = open_asset(&asset.browser_download_url, source).await?;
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
    let name = package_name(&asset.name, &latest, target);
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
            let mut hasher = Sha256::new();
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
                hasher.update(&chunk);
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
            Ok::<(u64, String), String>((received, hex_digest(hasher)))
        }
        .await
    };
    drop(out);
    let (received, checksum) = match outcome {
        Ok(done) => done,
        Err(error) => {
            let _ = fs::remove_file(&path);
            return Err(error);
        }
    };
    if received < 1024
        || total.is_some_and(|size| size != received)
        || (asset.size > 0 && asset.size != received)
        || expected_digest(&asset).is_some_and(|expected| expected != checksum)
    {
        let _ = fs::remove_file(&path);
        return Err("安装包不完整或校验失败，请重试".into());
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
    source: Source,
) -> Result<Downloaded, String> {
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err("更新安装包正在下载".into());
    }
    let result = download(state, progress, dir, source).await;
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
) -> Result<String, String> {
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
        Ok(String::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(name: &str) -> Asset {
        Asset {
            name: name.into(),
            size: 1,
            browser_download_url: format!(
                "https://github.com/Zero-zl-0/LumeMusic/releases/download/v0.4.3/{name}"
            ),
            digest: None,
        }
    }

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
            asset("LumeMusic_0.4.3_x64-setup.exe"),
            asset("LumeMusic-0.4.3-src.zip"),
        ];
        assert_eq!(
            pick_asset_for(&assets, "0.4.3", Target::Windows).map(|asset| asset.name.as_str()),
            Some("LumeMusic_0.4.3_x64-setup.exe")
        );
        assert!(pick_asset_for(&assets, "0.4.3", Target::Windows).is_some_and(|asset| {
            trusted(&asset.browser_download_url)
        }));
        for url in [
            "http://github.com/Zero-zl-0/LumeMusic/releases/download/v0.4.3/a.exe",
            "https://github.com.evil.test/x.exe",
            "https://github.com/other/LumeMusic/releases/download/v0.4.3/a.exe",
            "https://github.com/Zero-zl-0/LumeMusic/releases/x.exe",
        ] {
            assert!(!trusted(url), "{url}");
        }
    }

    #[test]
    fn picks_assets_per_platform() {
        let assets = vec![
            asset("LumeMusic_0.4.3_android.apk"),
            asset("LumeMusic_0.4.3_ios.ipa"),
            asset("LumeMusic_0.4.3_x64-setup.exe"),
            asset("SHA256SUMS.txt"),
        ];
        assert_eq!(
            pick_asset_for(&assets, "0.4.3", Target::Windows).map(|item| item.name.as_str()),
            Some("LumeMusic_0.4.3_x64-setup.exe")
        );
        assert_eq!(
            pick_asset_for(&assets, "0.4.3", Target::Android).map(|item| item.name.as_str()),
            Some("LumeMusic_0.4.3_android.apk")
        );
        assert_eq!(
            pick_asset_for(&assets, "0.4.3", Target::Ios).map(|item| item.name.as_str()),
            Some("LumeMusic_0.4.3_ios.ipa")
        );
        assert!(pick_asset_for(&assets, "0.4.3", Target::Other).is_none());
        let fallback = vec![asset("app-release.apk"), asset("app.ipa")];
        assert_eq!(
            pick_asset_for(&fallback, "0.4.3", Target::Android).map(|item| item.name.as_str()),
            Some("app-release.apk")
        );
        assert_eq!(
            pick_asset_for(&fallback, "0.4.3", Target::Ios).map(|item| item.name.as_str()),
            Some("app.ipa")
        );
        assert!(pick_asset_for(&fallback, "0.4.3", Target::Windows).is_none());
    }

    #[test]
    fn names_downloaded_packages() {
        assert_eq!(
            package_name("LumeMusic_0.4.3_x64-setup.exe", "0.4.3", Target::Windows),
            "LumeMusic_0.4.3_x64-setup.exe"
        );
        assert_eq!(
            package_name("LumeMusic_0.4.3_android.apk", "0.4.3", Target::Android),
            "LumeMusic_0.4.3_android.apk"
        );
        assert_eq!(
            package_name("LumeMusic_0.4.3_ios.ipa", "0.4.3", Target::Ios),
            "LumeMusic_0.4.3_ios.ipa"
        );
        assert_eq!(
            package_name("../weird", "0.4.3", Target::Windows),
            "LumeMusic-0.4.3-setup.exe"
        );
        assert_eq!(
            package_name("app.apk", "0.4.3", Target::Ios),
            "LumeMusic-0.4.3-ios.ipa"
        );
        assert_eq!(
            package_name("..evil.apk", "0.4.3", Target::Android),
            "evil.apk"
        );
    }

    #[test]
    fn builds_mirror_urls() {
        assert_eq!(Source::parse(None), Source::Github);
        assert_eq!(Source::parse(Some("github")), Source::Github);
        assert_eq!(Source::parse(Some("mirror")), Source::Mirror);
        assert_eq!(Source::parse(Some(" MIRROR ")), Source::Mirror);
        assert_eq!(
            via_mirror("https://gh-proxy.com/", RELEASE_URL),
            format!("https://gh-proxy.com/{RELEASE_URL}")
        );
        assert_eq!(
            via_mirror("https://gh-proxy.org", "https://github.com/x"),
            "https://gh-proxy.org/https://github.com/x"
        );
        let mirror = mirror_release_candidates();
        assert_eq!(mirror.len(), MIRRORS.len());
        assert!(mirror
            .iter()
            .all(|(url, mirrored)| *mirrored && url.ends_with(RELEASE_URL)));
        let assets = mirror_asset_candidates(
            "https://github.com/Zero-zl-0/LumeMusic/releases/download/v0.4.3/a.exe",
        );
        assert_eq!(assets.len(), MIRRORS.len());
        assert!(assets[0]
            .0
            .starts_with("https://gh-proxy.com/https://github.com/"));
        assert!(assets.iter().all(|(_, mirrored)| *mirrored));
        assert_eq!(
            merge_errors(
                "连接更新服务器超时".into(),
                "GitHub 接口请求过于频繁，请稍后重试".into()
            ),
            "GitHub 接口请求过于频繁，请稍后重试"
        );
        assert_eq!(
            merge_errors("版本信息格式无法识别".into(), "无法连接 GitHub".into()),
            "版本信息格式无法识别"
        );
        assert!(merge_errors("无法连接更新服务器".into(), "连接 GitHub 超时".into())
            .contains("镜像源或官方源"));
    }

    #[test]
    fn verifies_release_digests() {
        let mut hasher = Sha256::new();
        hasher.update(b"abc");
        assert_eq!(
            hex_digest(hasher),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut item = asset("a.exe");
        item.digest = Some(
            "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
        );
        assert_eq!(
            expected_digest(&item).as_deref(),
            Some("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        );
        item.digest = Some("md5:abc".into());
        assert!(expected_digest(&item).is_none());
        item.digest = Some("sha256:zz".into());
        assert!(expected_digest(&item).is_none());
    }
}
