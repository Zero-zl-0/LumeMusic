//! Short-lived playback sessions. The webview sees a random handle, never a proxy URL.
use crate::diagnostics::{self, Area, Level};
use crate::http_proxy::{media_part, read};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{
    http::{Request, Response},
    Manager, State, UriSchemeContext, UriSchemeResponder, WebviewWindow, Wry,
};
use tauri_plugin_http::reqwest::Response as Remote;
use tokio::sync::{watch, Mutex as AsyncMutex};

const MAX: usize = 96 * 1024 * 1024;
const FIRST: usize = 128 * 1024;
const BLOCK: usize = 512 * 1024;
const INVALID: &str = "音频分段信息无效";

#[cfg(target_os = "android")]
pub(crate) mod android;

struct Audio {
    url: String,
    len: usize,
    mime: &'static str,
    head: Vec<u8>,
    // A server ignoring Range is read sequentially from the original connection.
    pending: Option<Remote>,
    #[cfg(target_os = "android")]
    cache: Option<android::Cache>,
}

fn content_range(value: &str, start: usize, end: usize) -> Option<(usize, usize)> {
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (first, last) = range.split_once('-')?;
    let size: usize = total.parse().ok()?;
    let last: usize = last.parse().ok()?;
    (first.parse::<usize>().ok()? == start
        && start <= last
        && last <= end
        && last < size
        && size <= MAX)
        .then(|| (last - start + 1, size))
}

async fn partial(res: Remote, start: usize, end: usize) -> Result<(Vec<u8>, usize), String> {
    let (n, len) = res
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| content_range(v, start, end))
        .ok_or(INVALID)?;
    let data = read(res, n).await?;
    if data.len() != n {
        return Err(INVALID.into());
    }
    Ok((data, len))
}

impl Audio {
    async fn open(url: String) -> Result<Self, String> {
        let mut res = media_part(url.clone(), Some((0, FIRST - 1))).await?;
        if matches!(res.status().as_u16(), 400 | 403 | 416) {
            res = media_part(url.clone(), None).await?;
        }
        // Follow the validated final CDN URL for seeks instead of replaying redirects.
        let url = res.url().to_string();
        let (head, len, pending) = match res.status().as_u16() {
            206 => {
                let (bytes, len) = partial(res, 0, FIRST - 1).await?;
                (bytes, len, None)
            }
            200 => match res.content_length() {
                Some(n) if n > MAX as u64 => return Err("音频文件过大".into()),
                Some(n) => (Vec::new(), n as usize, Some(res)),
                None => {
                    let bytes = read(res, MAX).await?;
                    let n = bytes.len();
                    (bytes, n, None)
                }
            },
            status => return Err(format!("媒体请求失败 HTTP {status}")),
        };
        let mut audio = Self {
            url,
            len,
            mime: "audio/mpeg",
            head,
            pending,
            #[cfg(target_os = "android")]
            cache: None,
        };
        audio.fill(FIRST.min(len)).await?;
        let bytes = &audio.head;
        audio.mime = if bytes.starts_with(b"fLaC") {
            "audio/flac"
        } else if bytes.get(4..8) == Some(b"ftyp") {
            "audio/mp4"
        } else if bytes.starts_with(b"OggS") {
            "audio/ogg"
        } else if bytes.starts_with(b"RIFF") {
            "audio/wav"
        } else if bytes.len() < 8
            || matches!(
                bytes.iter().copied().find(|v| !v.is_ascii_whitespace()),
                Some(b'<' | b'{' | b'[')
            )
        {
            return Err("无效的音频响应".into());
        } else {
            "audio/mpeg"
        };
        Ok(audio)
    }

    async fn fill(&mut self, stop: usize) -> Result<(), String> {
        if let Some(res) = &mut self.pending {
            while self.head.len() < stop {
                let chunk = res
                    .chunk()
                    .await
                    .map_err(|_| "音频传输中断")?
                    .ok_or(INVALID)?;
                if self.head.len() + chunk.len() > self.len {
                    return Err(INVALID.into());
                }
                self.head.extend_from_slice(&chunk);
            }
            if self.head.len() == self.len {
                self.pending = None;
            }
        }
        Ok(())
    }

    async fn part(&mut self, start: usize, stop: usize) -> Result<Vec<u8>, String> {
        if start >= self.head.len() {
            self.fill(stop).await?;
        }
        if start < self.head.len() {
            return Ok(self.head[start..stop.min(self.head.len())].to_vec());
        }
        let res = media_part(self.url.clone(), Some((start, stop - 1))).await?;
        match res.status().as_u16() {
            206 => {
                let (bytes, n) = partial(res, start, stop - 1).await?;
                if n != self.len {
                    return Err(INVALID.into());
                }
                Ok(bytes)
            }
            200 => {
                let bytes = read(res, self.len).await?;
                if bytes.len() != self.len {
                    return Err(INVALID.into());
                }
                self.head = bytes;
                Ok(self.head[start..stop].to_vec())
            }
            status => Err(format!("音频分段请求失败 HTTP {status}")),
        }
    }

    async fn buffer(&mut self) -> Result<(), String> {
        self.fill(self.len).await?;
        // A non-range protocol read and a compatibility retry can overlap.
        // Save the completed prefix so they don't download the same data twice.
        while self.head.len() < self.len {
            let start = self.head.len();
            let tail = self.part(start, self.len).await?;
            if self.head.len() == start {
                self.head.extend_from_slice(&tail);
            }
        }
        Ok(())
    }
}

struct Session {
    created: Instant,
    data: AsyncMutex<Option<Audio>>,
    stop: watch::Sender<bool>,
}
impl Session {
    async fn run<T>(
        &self,
        seconds: u64,
        request: impl std::future::Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let mut stopped = self.stop.subscribe();
        if *stopped.borrow() {
            return Err("已停止播放".into());
        }
        tokio::select! {
            _ = stopped.changed() => Err("已停止播放".into()),
            result = tokio::time::timeout(Duration::from_secs(seconds),request) => result.map_err(|_|"音频请求超时")?,
        }
    }
}

#[derive(Default)]
pub struct Streams(Mutex<HashMap<String, Arc<Session>>>);
impl Streams {
    fn get(&self, id: &str) -> Option<Arc<Session>> {
        self.0.lock().ok()?.get(id).cloned()
    }
    fn close(&self, id: &str) {
        if let Ok(mut map) = self.0.lock() {
            if let Some(session) = map.remove(id) {
                session.stop.send_replace(true);
            }
        }
    }
}

#[tauri::command]
pub async fn open_audio(
    window: WebviewWindow,
    sessions: State<'_, Streams>,
    id: String,
    url: String,
) -> Result<(), String> {
    if window.label() != "main" || id.len() != 32 || !id.bytes().all(|v| v.is_ascii_hexdigit()) {
        return Err("无效播放请求".into());
    }
    let session = Arc::new(Session {
        created: Instant::now(),
        data: AsyncMutex::new(None),
        stop: watch::channel(false).0,
    });
    {
        let mut map = sessions.0.lock().map_err(|_| "播放会话不可用")?;
        if map.contains_key(&id) {
            return Err("重复播放请求".into());
        }
        if map.len() >= 5 {
            if let Some(old) = map
                .iter()
                .min_by_key(|(_, s)| s.created)
                .map(|(key, _)| key.clone())
            {
                if let Some(prev) = map.remove(&old) {
                    prev.stop.send_replace(true);
                }
            }
        }
        map.insert(id.clone(), session.clone());
    }
    match session.run(8, Audio::open(url)).await {
        Ok(audio) => {
            *session.data.lock().await = Some(audio);
            Ok(())
        }
        Err(e) => {
            sessions.close(&id);
            Err(e)
        }
    }
}

#[tauri::command]
pub fn close_audio(window: WebviewWindow, sessions: State<'_, Streams>, id: String) {
    if window.label() == "main" {
        sessions.close(&id);
    }
}

#[tauri::command]
pub async fn whole_audio(
    window: WebviewWindow,
    sessions: State<'_, Streams>,
    id: String,
) -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    let s = sessions.get(&id).ok_or("播放会话已结束")?;
    let bytes = s
        .run(35, async {
            let mut lock = s.data.lock().await;
            let mut audio = lock.take().ok_or("音频未就绪")?;
            audio.buffer().await?;
            Ok(audio.head)
        })
        .await?;
    Ok(tauri::ipc::Response::new(bytes))
}

// All internal ranges are half-open. A player commonly probes bytes=0-1 first.
fn range(value: &str, len: usize) -> Option<(usize, usize)> {
    let (a, b) = value.strip_prefix("bytes=")?.split_once('-')?;
    let (start, stop) = if a.is_empty() {
        (len.saturating_sub(b.parse().ok()?), len)
    } else {
        (
            a.parse::<usize>().ok()?,
            if b.is_empty() {
                len
            } else {
                b.parse::<usize>().ok()?.saturating_add(1).min(len)
            },
        )
    };
    (start < stop).then_some((start, stop))
}

fn response(status: u16) -> tauri::http::response::Builder {
    Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Headers", "Range")
        .header("Access-Control-Allow-Methods", "HEAD,GET,OPTIONS")
        .header(
            "Access-Control-Expose-Headers",
            "Content-Length,Content-Range,Accept-Ranges",
        )
        .header("Cache-Control", "no-store")
        .header("Accept-Ranges", "bytes")
        .header("X-Content-Type-Options", "nosniff")
}

async fn handle(session: &Session, req: Request<Vec<u8>>) -> Result<Response<Vec<u8>>, String> {
    let mut lock = session.data.lock().await;
    let audio = lock.as_mut().ok_or("音频未就绪")?;
    let len = audio.len;
    let (builder, size, body) = match req.method().as_str() {
        "OPTIONS" => (response(204), 0, vec![]),
        "HEAD" => (response(200), len, vec![]),
        "GET" => {
            if let Some(value) = req.headers().get("range") {
                if let Some((start, stop)) = value.to_str().ok().and_then(|v| range(v, len)) {
                    let bytes = audio.part(start, stop.min(start + BLOCK)).await?;
                    let last = start + bytes.len() - 1;
                    (
                        response(206)
                            .header("Content-Range", format!("bytes {start}-{last}/{len}")),
                        bytes.len(),
                        bytes,
                    )
                } else {
                    (
                        response(416).header("Content-Range", format!("bytes */{len}")),
                        0,
                        vec![],
                    )
                }
            } else {
                audio.buffer().await?;
                (response(200), len, audio.head.clone())
            }
        }
        _ => (response(405), 0, vec![]),
    };
    builder
        .header("Content-Length", size)
        .header("Content-Type", audio.mime)
        .body(body)
        .map_err(|e| e.to_string())
}

pub fn serve(
    ctx: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let id = request.uri().path().trim_start_matches('/');
    let session = ctx
        .app_handle()
        .state::<Streams>()
        .get(id)
        .filter(|_| ctx.webview_label() == "main");
    tauri::async_runtime::spawn(async move {
        let result = if let Some(s) = session {
            let timeout = if request.headers().contains_key("range") {
                12
            } else {
                35
            };
            let started = Instant::now();
            let outcome = s.run(timeout, handle(&s, request)).await;
            if let Err(error) = &outcome {
                if !*s.stop.borrow() {
                    let reason = match error.as_str() {
                        INVALID => "分段范围不一致",
                        "音频请求超时" => "超时",
                        "音频传输中断" => "传输中断",
                        _ => "读取错误",
                    };
                    diagnostics::record(
                        Level::Warn,
                        Area::Playback,
                        "音频分段请求失败",
                        format!("{reason} · {} ms", started.elapsed().as_millis()),
                    );
                }
            }
            outcome.ok()
        } else {
            None
        };
        responder
            .respond(result.unwrap_or_else(|| response(404).body(Vec::new()).unwrap_or_default()));
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test(flavor = "current_thread")]
    async fn serve_cached_prefix_and_reject_invalid_seeks() {
        let s = Session {
            data: AsyncMutex::new(Some(Audio {
                url: String::new(),
                len: 2000000,
                head: vec![17; FIRST],
                mime: "audio/mpeg",
                pending: None,
                #[cfg(target_os = "android")]
                cache: None,
            })),
            stop: watch::channel(false).0,
            created: Instant::now(),
        };
        let request = |range: &str| {
            Request::builder()
                .header("Range", range)
                .body(Vec::new())
                .unwrap()
        };
        let probe = handle(&s, request("bytes=0-1")).await.unwrap();
        assert_eq!(probe.status(), 206);
        assert_eq!(probe.headers()["Content-Range"], "bytes 0-1/2000000");
        assert_eq!(probe.body(), &[17, 17]);
        let prefix = handle(&s, request("bytes=0-")).await.unwrap();
        assert_eq!(prefix.body().len(), FIRST);
        assert_eq!(prefix.headers()["Content-Range"], "bytes 0-131071/2000000");
        let invalid = handle(&s, request("bytes=2000001-")).await.unwrap();
        assert_eq!(invalid.status(), 416);
        assert_eq!(invalid.headers()["Content-Range"], "bytes */2000000");
        s.stop.send_replace(true);
        assert!(s.run(1, handle(&s, request("bytes=0-1"))).await.is_err());
    }

    #[test]
    fn webview_seek_and_probe() {
        assert_eq!(range("bytes=0-1", 100), Some((0, 2)));
        assert_eq!(range("bytes=-4", 100), Some((96, 100)));
        assert_eq!(range("bytes=72-", 100), Some((72, 100)));
        assert_eq!(range("bytes=72-104", 100), Some((72, 100)));
        for value in ["bytes=0-1,4-5", "bytes=100-", "bytes=-0", "bytes=5-4"] {
            assert_eq!(range(value, 100), None);
        }
    }
    #[test]
    fn upstream_must_match_requested_range() {
        assert_eq!(content_range("bytes 2-9/10", 2, 15), Some((8, 10)));
        assert_eq!(content_range("bytes 0-9/10", 2, 15), None);
        assert_eq!(content_range("bytes 2-10/10", 2, 15), None);
        assert_eq!(content_range("bytes 2-9/10", 2, 6), None);
    }
}
