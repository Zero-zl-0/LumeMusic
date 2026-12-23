use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, net::IpAddr, time::Duration};
use tauri_plugin_http::reqwest::{header, redirect, Client, Method, Response};
use url::Url;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    timeout_ms: Option<u64>,
    binary: Option<bool>,
    max_bytes: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    status: u16,
    url: String,
    headers: HashMap<String, String>,
    body: String,
    binary: bool,
}

#[cfg_attr(mobile, allow(dead_code))]
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, _, _] = v.octets();
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_documentation()
                || a == 0
                || a >= 224
                || (a == 100 && (64..128).contains(&b))
                || (a == 198 && (18..=19).contains(&b))
                || (a == 192 && b == 0))
        }
        IpAddr::V6(v) => {
            let [a, b, ..] = v.segments();
            (0x2000..0x4000).contains(&a)
                && a != 0x2002
                && !(a == 0x2001 && (b == 0xdb8 || b < 0x200))
        }
    }
}

fn origin(host: &str) -> Option<&'static str> {
    [
        ("163.com", "https://music.163.com"),
        ("126.net", "https://music.163.com"),
        ("qq.com", "https://y.qq.com"),
        ("gtimg.cn", "https://y.qq.com"),
        ("qlogo.cn", "https://y.qq.com"),
        ("kugou.com", "https://www.kugou.com"),
        ("kgimg.com", "https://www.kugou.com"),
        ("kuwo.cn", "https://www.kuwo.cn"),
    ]
    .into_iter()
    .find(|(domain, _)| host == *domain || host.ends_with(&format!(".{domain}")))
    .map(|(_, site)| site)
}

// Reuse connections only for the domain whose public addresses were pinned.
// Do not hold the pool lock across DNS or network I/O.
type Pool = HashMap<String, (std::time::Instant, Client)>;
static CLIENTS: std::sync::OnceLock<std::sync::Mutex<Pool>> = std::sync::OnceLock::new();

async fn client_for(host: &str) -> Result<Client, String> {
    let pool = CLIENTS.get_or_init(Default::default);
    if let Ok(mut entries) = pool.lock() {
        entries.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(90));
        if let Some((_, client)) = entries.get(host) {
            return Ok(client.clone());
        }
    }
    let agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 LumeMusic/0.2";
    let builder = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(redirect::Policy::none())
        .pool_max_idle_per_host(4)
        .connect_timeout(Duration::from_secs(6))
        .user_agent(agent);
    // On Android and iOS a system VPN commonly maps hostnames to fake or
    // private addresses (Clash/Mihomo, Surge and Shadowrocket fake-IP pools
    // such as 198.18.x.x, or a LAN DNS relay). Pinning and rejecting those
    // answers would block every online request while the VPN is active, so
    // mobile lets the system resolver supply addresses per connection and does
    // not cache the answers. Desktop keeps the pinned public-address check.
    #[cfg(not(mobile))]
    let builder = {
        let addresses: Vec<_> = tokio::net::lookup_host((host, 443))
            .await
            .map_err(|_| "DNS 解析失败")?
            .take(16)
            .collect();
        if addresses.is_empty() || addresses.iter().any(|a| !public(a.ip())) {
            return Err("已阻止访问本地或保留地址".into());
        }
        // Pin the validated answers for this hop. The TLS name is still the original host.
        builder.resolve_to_addrs(host, &addresses)
    };
    let client = builder.build().map_err(|_| "网络初始化失败")?;

    if let Ok(mut entries) = pool.lock() {
        if entries.len() >= 32 {
            if let Some(key) = entries
                .iter()
                .min_by_key(|(_, entry)| entry.0)
                .map(|(k, _)| k.clone())
            {
                entries.remove(&key);
            }
        }
        entries.insert(host.to_owned(), (std::time::Instant::now(), client.clone()));
    }
    Ok(client)
}

async fn send(input: &HttpRequest, media: bool) -> Result<Response, String> {
    if input.url.len() > 16384 || input.body.as_ref().is_some_and(|s| s.len() > 1048576) {
        return Err("请求过大".into());
    }
    let mut url = Url::parse(&input.url).map_err(|_| "链接无效")?;
    let mut method = match input.method.as_deref().unwrap_or("GET") {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "HEAD" => Method::HEAD,
        _ => return Err("不支持该方法".into()),
    };
    for hop in 0..=5 {
        let host = url.domain().ok_or("仅允许公网域名")?;
        let lower = host.to_ascii_lowercase();
        if url.scheme() != "https"
            || url.port_or_known_default() != Some(443)
            || !url.username().is_empty()
            || url.password().is_some()
            || host.ends_with('.')
            || lower == "localhost"
            || lower.ends_with(".localhost")
        {
            return Err("仅允许标准 HTTPS 网址".into());
        }
        let client = client_for(host).await?;
        let mut req = client.request(method.clone(), url.clone());
        if hop == 0 {
            if let Some(headers) = &input.headers {
                for (name, value) in headers {
                    let key = name.to_ascii_lowercase();
                    if headers.len() > 32
                        || value.len() > 8192
                        || !matches!(
                            key.as_str(),
                            "accept"
                                | "accept-language"
                                | "content-type"
                                | "range"
                                | "if-none-match"
                                | "cache-control"
                        ) && !key.starts_with("x-")
                    {
                        return Err("不允许的请求头".into());
                    }
                    req = req.header(name, value);
                }
            }
            if let Some(body) = &input.body {
                req = req.body(body.clone());
            }
        }
        if hop > 0 && method == Method::GET {
            if let Some(range) = input.headers.as_ref().and_then(|h| h.get("range")) {
                req = req.header(header::RANGE, range);
            }
        }
        if let Some(site) = origin(host) {
            req = req
                .header(header::REFERER, format!("{site}/"))
                .header(header::ORIGIN, site);
        }
        let res = req.send().await.map_err(|e| {
            if e.is_timeout() {
                "网络连接超时".to_string()
            } else if e.is_connect() {
                "网络连接失败".to_string()
            } else {
                e.without_url().to_string()
            }
        })?;
        if !matches!(res.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            return Ok(res);
        }
        if method == Method::POST && matches!(res.status().as_u16(), 307 | 308) {
            return Err("不转发 POST 正文".into());
        }
        let loc = res
            .headers()
            .get(header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or("重定向缺少地址")?;
        url = url.join(loc).map_err(|_| "重定向地址无效")?;
        // Some media endpoints advertise an HTTP CDN in Location. Try its
        // TLS endpoint only. The next hop still gets every normal URL check.
        if cfg!(target_os = "ios") && media && url.scheme() == "http" && url.port().is_none() {
            url.set_scheme("https").map_err(|_| "媒体 HTTPS 重定向无效")?;
        }
        if method != Method::HEAD {
            method = Method::GET;
        }
    }
    Err("重定向次数过多".into())
}

pub(crate) async fn read(res: Response, limit: usize) -> Result<Vec<u8>, String> {
    read_body(res, limit, None).await
}

async fn read_body(
    mut res: Response,
    limit: usize,
    idle: Option<Duration>,
) -> Result<Vec<u8>, String> {
    let length = res.content_length();
    if length.is_some_and(|size| size > limit as u64) {
        return Err("文件过大".into());
    }
    // Audio files often include a Content-Length; reserve once instead of
    // repeatedly growing and copying a large download buffer.
    let mut data = Vec::with_capacity(length.unwrap_or(0).min(limit as u64) as usize);
    loop {
        let chunk = match idle {
            Some(wait) => tokio::time::timeout(wait, res.chunk())
                .await
                .map_err(|_| "音频数据等待超时")?,
            None => res.chunk().await,
        };
        let Some(part) = chunk.map_err(|_| "下载中断")? else {
            break;
        };
        if data.len() + part.len() > limit {
            return Err("响应超过大小限制".into());
        }
        data.extend_from_slice(&part);
    }
    Ok(data)
}

#[derive(Default)]
pub struct Requests(std::sync::Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>);

impl Requests {
    pub(crate) async fn run<T>(
        &self,
        id: Option<String>,
        task: impl std::future::Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let Some(id) = id else { return task.await };
        if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("请求标识无效".into());
        }
        let (stop, cancelled) = tokio::sync::oneshot::channel();
        {
            let mut map = self.0.lock().map_err(|_| "网络请求不可用")?;
            if map.contains_key(&id) || map.len() >= 96 {
                return Err("网络请求已存在或数量过多".into());
            }
            map.insert(id.clone(), stop);
        }
        let result = tokio::select! {
            _ = cancelled => Err("请求已取消".into()),
            result = task => result,
        };
        if let Ok(mut map) = self.0.lock() {
            map.remove(&id);
        }
        result
    }
}

#[tauri::command]
pub fn cancel_request(
    window: tauri::WebviewWindow,
    requests: tauri::State<'_, Requests>,
    id: String,
) {
    if window.label() != "main" {
        return;
    }
    if let Ok(mut map) = requests.0.lock() {
        if let Some(stop) = map.remove(&id) {
            let _ = stop.send(());
        }
    }
}

#[tauri::command]
pub async fn cloud_request(
    window: tauri::WebviewWindow,
    server: String,
    action: String,
    token: Option<String>,
    body: String,
) -> Result<(u16, String), String> {
    const LIMIT: usize = 12 * 1024 * 1024 + 1024;
    let mut url = Url::parse(&server).map_err(|_| "同步服务器地址无效")?;
    let host = url.host_str().ok_or("缺少服务器地址")?.to_owned();
    if window.label() != "main"
        || !matches!(
            action.as_str(),
            "register" | "login" | "logout" | "pull" | "push"
        )
        || body.len() > LIMIT
        || url.scheme() != "https"
        || url.origin().ascii_serialization() != server
        || url.port().is_some()
        || host.ends_with('.')
        || host == "localhost"
        || host.ends_with(".localhost")
    {
        return Err("同步请求无效".into());
    }
    url.set_path(&format!("/v1/{action}"));
    // Same HTTPS and DNS policy as playback. Never follow a redirect with account data.
    tokio::time::timeout(Duration::from_secs(35), async {
        let mut req = client_for(&host)
            .await?
            .post(url)
            .header(header::CONTENT_TYPE, "application/json")
            .body(body);
        if let Some(token) = token {
            req = req.bearer_auth(token);
        }
        let res = req.send().await.map_err(|_| "同步服务器连接失败")?;
        let status = res.status().as_u16();
        let payload = if status == 200 {
            String::from_utf8(read(res, LIMIT).await?).map_err(|_| "同步响应无效")?
        } else {
            String::new()
        };
        Ok((status, payload))
    })
    .await
    .map_err(|_| "同步超时")?
}

#[tauri::command]
pub async fn http_proxy(
    window: tauri::WebviewWindow,
    request: HttpRequest,
    requests: tauri::State<'_, Requests>,
    request_id: Option<String>,
) -> Result<Reply, String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    requests.run(request_id, proxy(request)).await
}

async fn proxy(request: HttpRequest) -> Result<Reply, String> {
    let timeout = Duration::from_millis(request.timeout_ms.unwrap_or(10000).clamp(500, 30000));
    tokio::time::timeout(timeout, async {
        let res = send(&request, false).await?;
        let headers: HashMap<String, String> = res
            .headers()
            .iter()
            .filter(|(k, _)| {
                matches!(
                    k.as_str(),
                    "content-type" | "content-length" | "etag" | "last-modified" | "content-range"
                )
            })
            .filter_map(|(k, v)| Some((k.to_string(), v.to_str().ok()?.to_string())))
            .collect();
        let status = res.status().as_u16();
        let url = res.url().to_string();
        let bytes = read(res, request.max_bytes.unwrap_or(4194304).min(8388608)).await?;
        let binary = request.binary.unwrap_or(false);
        let body = if binary {
            STANDARD.encode(bytes)
        } else {
            let charset = headers
                .get("content-type")
                .and_then(|s| {
                    s.split(';').skip(1).find_map(|v| {
                        v.trim()
                            .split_once('=')
                            .filter(|(k, _)| k.eq_ignore_ascii_case("charset"))
                            .map(|(_, v)| v.trim_matches('"'))
                    })
                })
                .and_then(|s| encoding_rs::Encoding::for_label(s.as_bytes()))
                .unwrap_or(encoding_rs::UTF_8);
            let (text, _, errors) = charset.decode(&bytes);
            if errors {
                return Err("文本解码失败".into());
            }
            text.into_owned()
        };
        Ok(Reply {
            status,
            url,
            headers,
            body,
            binary,
        })
    })
    .await
    .map_err(|_| "网络请求超时")?
}

pub(crate) async fn media_response(url: String) -> Result<Response, String> {
    media_part(url, None).await
}

pub(crate) async fn media_part(
    url: String,
    range: Option<(usize, usize)>,
) -> Result<Response, String> {
    let request = HttpRequest {
        url,
        method: None,
        headers: range
            .map(|(start, end)| HashMap::from([("range".into(), format!("bytes={start}-{end}"))])),
        body: None,
        binary: Some(true),
        timeout_ms: None,
        max_bytes: None,
    };
    send(&request, true).await
}

#[tauri::command]
pub async fn media_bytes(
    window: tauri::WebviewWindow,
    url: String,
    cover: bool,
    timeout_ms: Option<u64>,
    requests: tauri::State<'_, Requests>,
    request_id: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    requests
        .run(request_id, read_media(url, cover, timeout_ms))
        .await
        .map(tauri::ipc::Response::new)
}

pub(crate) async fn read_media(
    url: String,
    cover: bool,
    timeout_ms: Option<u64>,
) -> Result<Vec<u8>, String> {
    let limit = if cover {
        12000
    } else {
        timeout_ms.unwrap_or(60000).clamp(1000, 60000)
    };
    tokio::time::timeout(Duration::from_millis(limit), async {
        // iOS needs a complete file. Keep the full budget for active transfers,
        // but let the resolver move on when the CDN stops responding.
        let ios_audio = cfg!(target_os = "ios") && !cover;
        let res = if ios_audio {
            tokio::time::timeout(Duration::from_secs(8), media_response(url))
                .await
                .map_err(|_| "音频响应头超时")??
        } else {
            media_response(url).await?
        };
        if !res.status().is_success() {
            return Err(format!("媒体 HTTP {}", res.status()));
        }
        let max_bytes = if cover { 5242880 } else { 100663296 };
        let idle = ios_audio.then_some(Duration::from_secs(6));
        let data = read_body(res, max_bytes, idle).await?;
        if data.is_empty() {
            return Err("媒体内容为空".into());
        }
        Ok(data)
    })
    .await
    .map_err(|_| "媒体加载超时")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test(flavor = "current_thread")]
    async fn cancelled_request_drops_network_future() {
        let requests = Requests::default();
        let id = "a".repeat(32);
        let waiting = requests.run::<()>(Some(id.clone()), std::future::pending());
        let cancel = async {
            tokio::task::yield_now().await;
            requests
                .0
                .lock()
                .unwrap()
                .remove(&id)
                .unwrap()
                .send(())
                .unwrap();
        };
        let (result, _) = tokio::join!(waiting, cancel);
        assert_eq!(result, Err("请求已取消".into()));
        assert!(requests.0.lock().unwrap().is_empty());
    }

    #[test]
    fn reject_reserved() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "169.254.169.254",
            "::1",
            "::ffff:127.0.0.1",
            "192.168.2.1",
            "fc00::1",
        ] {
            assert!(!public(ip.parse().unwrap()));
        }
        assert!(public("1.1.1.1".parse().unwrap()));
        assert_eq!(origin("notqq.com"), None);
        assert_eq!(origin("c.y.qq.com"), Some("https://y.qq.com"));
        assert_eq!(origin("q.qlogo.cn"), Some("https://y.qq.com"));
        assert_eq!(origin("thirdqq.qlogo.cn"), Some("https://y.qq.com"));
    }
}
