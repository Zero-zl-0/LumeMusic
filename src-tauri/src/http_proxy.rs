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

async fn send(input: &HttpRequest) -> Result<Response, String> {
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
        if url.scheme() != "https"
            || url.port_or_known_default() != Some(443)
            || !url.username().is_empty()
            || url.password().is_some()
            || host.ends_with('.')
        {
            return Err("仅允许标准 HTTPS 网址".into());
        }
        let addresses: Vec<_> = tokio::net::lookup_host((host, 443))
            .await
            .map_err(|_| "DNS 解析失败")?
            .take(16)
            .collect();
        if addresses.is_empty() || addresses.iter().any(|a| !public(a.ip())) {
            return Err("已阻止访问本地或保留地址".into());
        }
        // Pin the validated answers for this hop. The TLS name is still the original host.
        let client = Client::builder().https_only(true).no_proxy().redirect(redirect::Policy::none())
            .connect_timeout(Duration::from_secs(6)).resolve_to_addrs(host,&addresses)
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 LumeMusic/0.2")
            .build().map_err(|_|"网络初始化失败")?;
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
        if let Some(site) = origin(host) {
            req = req
                .header(header::REFERER, format!("{site}/"))
                .header(header::ORIGIN, site);
        }
        let res = req.send().await.map_err(|e| e.without_url().to_string())?;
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
        if method != Method::HEAD {
            method = Method::GET;
        }
    }
    Err("重定向次数过多".into())
}

async fn read(mut res: Response, limit: usize) -> Result<Vec<u8>, String> {
    let length = res.content_length();
    if length.is_some_and(|size| size > limit as u64) {
        return Err("文件过大".into());
    }
    // Audio files often include a Content-Length; reserve once instead of
    // repeatedly growing and copying a large download buffer.
    let mut data = Vec::with_capacity(length.unwrap_or(0).min(limit as u64) as usize);
    while let Some(part) = res.chunk().await.map_err(|_| "下载中断")? {
        if data.len() + part.len() > limit {
            return Err("响应超过大小限制".into());
        }
        data.extend_from_slice(&part);
    }
    Ok(data)
}

#[tauri::command]
pub async fn http_proxy(
    window: tauri::WebviewWindow,
    request: HttpRequest,
) -> Result<Reply, String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    let timeout = Duration::from_millis(request.timeout_ms.unwrap_or(10000).clamp(500, 30000));
    tokio::time::timeout(timeout, async {
        let res = send(&request).await?;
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
    send(&HttpRequest {
        url,
        method: None,
        headers: None,
        body: None,
        binary: Some(true),
        timeout_ms: None,
        max_bytes: None,
    })
    .await
}

#[tauri::command]
pub async fn media_bytes(
    window: tauri::WebviewWindow,
    url: String,
    cover: bool,
    timeout_ms: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    let limit = if cover {
        12000
    } else {
        timeout_ms.unwrap_or(60000).clamp(1000, 60000)
    };
    tokio::time::timeout(Duration::from_millis(limit), async {
        let res = media_response(url).await?;
        if !res.status().is_success() {
            return Err(format!("媒体 HTTP {}", res.status()));
        }
        let data = read(res, if cover { 5242880 } else { 100663296 }).await?;
        if data.is_empty() {
            return Err("媒体内容为空".into());
        }
        Ok(tauri::ipc::Response::new(data))
    })
    .await
    .map_err(|_| "媒体加载超时")?
}
#[cfg(test)]
mod tests {
    use super::*;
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
