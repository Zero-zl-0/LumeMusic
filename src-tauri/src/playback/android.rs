//! MediaDataSource calls us on Android's extractor threads, not the UI thread.
//! Only the opaque session id and the requested offset cross JNI.
use super::{content_range, media_part, Audio, Remote, Session, Streams, BLOCK, FIRST, INVALID};
use crate::diagnostics::{self, Area, Level};
use jni::{
    objects::{JObject, JString},
    sys::{jbyteArray, jlong},
    JNIEnv,
};
use std::{
    path::Path,
    sync::{Arc, OnceLock},
    time::Duration,
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufWriter, SeekFrom},
    sync::{watch, Mutex},
    time::timeout,
};

// The decoder must be able to read a completed block even while the next
// network request is stalled. Only publish offsets after flushing the writer.
pub(super) struct Cache {
    reader: File,
    ready: watch::Receiver<usize>,
    sequential: bool,
}

struct Writer {
    file: BufWriter<File>,
    ready: watch::Sender<usize>,
    len: usize,
}

fn cache_files(path: &Path) -> std::io::Result<(File, File)> {
    let writer = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    let reader = std::fs::File::open(path);
    // Independent cursors on the same private inode. Android reclaims the
    // bytes when both handles close, including on process death.
    std::fs::remove_file(path)?;
    Ok((File::from_std(reader?), File::from_std(writer)))
}

impl Cache {
    async fn read(&mut self, start: usize, stop: usize) -> Option<Vec<u8>> {
        // A seek or an extractor probing the file footer should use Range
        // immediately, without waiting for the entire song to arrive.
        let mut end = *self.ready.borrow();
        if !self.sequential && start > end + BLOCK {
            return None;
        }
        if start >= end {
            let seconds = if self.sequential { 6 } else { 2 };
            let wait = self.ready.wait_for(|available| *available > start);
            end = *timeout(Duration::from_secs(seconds), wait).await.ok()?.ok()?;
        }
        let mut bytes = vec![0; end.min(stop) - start];
        self.reader.seek(SeekFrom::Start(start as u64)).await.ok()?;
        self.reader.read_exact(&mut bytes).await.ok()?;
        Some(bytes)
    }
}

impl Writer {
    async fn run(
        &mut self,
        cdn: &str,
        original: &str,
        mut pending: Option<Remote>,
    ) -> Result<(), String> {
        // Re-resolve the original redirect on retry. The last attempt also
        // works with endpoints that stop accepting Range after the first GET.
        for (url, delay) in [(cdn, 300), (original, 800)] {
            match self.download(url, pending.take(), false).await {
                Ok(()) => return Ok(()),
                Err(error) if error == "缓存写入失败" => return Err(error),
                Err(error) => warn("Android 音频预读中断，尝试续传", &error),
            }
            tokio::time::sleep(Duration::from_millis(delay)).await;
        }
        self.download(original, None, true).await
    }

    async fn receive(&mut self, mut res: Remote, mut pos: usize, end: usize) -> Result<(), String> {
        let mut offset = *self.ready.borrow();
        self.file
            .seek(SeekFrom::Start(offset as u64))
            .await
            .map_err(|_| "缓存写入失败")?;
        while pos < end {
            let chunk = timeout(Duration::from_secs(5), res.chunk())
                .await
                .map_err(|_| "音频请求超时")?
                .map_err(|_| "音频传输中断")?
                .ok_or(INVALID)?;
            let next = pos + chunk.len();
            if next > end || pos > offset {
                return Err(INVALID.into());
            }
            // Some servers ignore Range on reconnect. Skip the bytes already
            // cached rather than appending the beginning of the file twice.
            if next > offset {
                self.file
                    .write_all(&chunk[offset - pos..])
                    .await
                    .map_err(|_| "缓存写入失败")?;
                offset = next;
                let buffered = offset - *self.ready.borrow();
                if offset == end || buffered >= FIRST {
                    self.file.flush().await.map_err(|_| "缓存写入失败")?;
                    self.ready.send_replace(offset);
                }
            }
            pos = next;
        }
        Ok(())
    }

    async fn download(
        &mut self,
        url: &str,
        mut pending: Option<Remote>,
        whole: bool,
    ) -> Result<(), String> {
        loop {
            let start = *self.ready.borrow();
            if start >= self.len {
                return Ok(());
            }
            if let Some(res) = pending.take() {
                // Audio::open already consumed the prefix of this HTTP 200.
                self.receive(res, start, self.len).await?;
                continue;
            }
            let range = (!whole).then_some((start, self.len - 1));
            let res = timeout(Duration::from_secs(6), media_part(url.to_owned(), range))
                .await
                .map_err(|_| "音频请求超时")??;
            let (pos, end) = match res.status().as_u16() {
                206 => {
                    let (count, total) = res
                        .headers()
                        .get("content-range")
                        .and_then(|value| value.to_str().ok())
                        .and_then(|value| content_range(value, start, self.len - 1))
                        .ok_or(INVALID)?;
                    if total != self.len {
                        return Err(INVALID.into());
                    }
                    (start, start + count)
                }
                200 if res.content_length() == Some(self.len as u64) => (0, self.len),
                _ => return Err(INVALID.into()),
            };
            self.receive(res, pos, end).await?;
        }
    }
}

fn warn(message: &'static str, error: &str) {
    let cause = match error {
        INVALID => "响应或分段范围不一致",
        "音频请求超时" | "缓存写入失败" | "音频传输中断" => error,
        _ => "媒体读取失败",
    };
    diagnostics::record(Level::Warn, Area::Playback, message, cause.to_owned());
}

fn streams() -> &'static Streams {
    static STREAMS: OnceLock<Streams> = OnceLock::new();
    STREAMS.get_or_init(Streams::default)
}

pub(crate) async fn open(id: &str, url: String, dir: Option<&Path>) -> Result<usize, String> {
    let mut audio = timeout(Duration::from_secs(8), Audio::open(url.clone()))
        .await
        .map_err(|_| "音频响应头超时")??;
    let len = audio.len;
    let mut preload = None;
    if let Some(dir) = dir.filter(|_| audio.head.len() < len) {
        let path = dir.join(format!("lume-stream-{id}"));
        match cache_files(&path) {
            Ok((reader, file)) => {
                let (ready, progress) = watch::channel(audio.head.len());
                audio.cache = Some(Cache {
                    reader,
                    ready: progress,
                    sequential: audio.pending.is_some(),
                });
                let writer = Writer {
                    file: BufWriter::with_capacity(FIRST, file),
                    ready,
                    len,
                };
                preload = Some((writer, audio.pending.take(), audio.url.clone()));
            }
            Err(_) => warn("Android 暂存不可用，按需读取", "缓存写入失败"),
        }
    }
    let session = Arc::new(Session {
        created: std::time::Instant::now(),
        data: Mutex::new(Some(audio)),
        stop: watch::channel(false).0,
    });
    let mut map = streams().0.lock().map_err(|_| "播放会话不可用")?;
    if map.len() >= 6 || map.contains_key(id) {
        return Err("播放会话已存在或数量过多".into());
    }
    map.insert(id.to_owned(), session.clone());
    drop(map);
    if let Some((mut writer, pending, cdn)) = preload {
        tauri::async_runtime::spawn(async move {
            let result = session.run(180, writer.run(&cdn, &url, pending)).await;
            if let Err(error) = result {
                if !*session.stop.borrow() {
                    warn("Android 音频预读失败，按需读取", &error);
                }
            }
        });
    }
    Ok(len)
}

pub(crate) fn close(id: &str) {
    streams().close(id);
}

async fn read(id: &str, start: usize) -> Option<Vec<u8>> {
    let session = streams().get(id)?;
    let result = session
        .run(12, async {
            let mut data = session.data.lock().await;
            let audio = data.as_mut().ok_or("音频未就绪")?;
            if start >= audio.len {
                return Err("读取位置超出音频长度".into());
            }
            let stop = (start + BLOCK).min(audio.len);
            if start < audio.head.len() {
                return audio.part(start, stop).await;
            }
            if let Some(cache) = &mut audio.cache {
                if let Some(bytes) = cache.read(start, stop).await {
                    return Ok(bytes);
                }
            }
            if let Ok(Ok(bytes)) = timeout(Duration::from_secs(5), audio.part(start, stop)).await {
                return Ok(bytes);
            }
            // Reconnect instead of trying to read the same failed HTTP body.
            audio.pending = None;
            if let Some(cache) = &mut audio.cache {
                if let Some(bytes) = cache.read(start, stop).await {
                    return Ok(bytes);
                }
            }
            audio.part(start, stop).await
        })
        .await;
    if let Err(error) = &result {
        if !*session.stop.borrow() {
            warn("Android 音频分段读取失败", error);
        }
    }
    result.ok()
}

#[no_mangle]
pub extern "system" fn Java_com_lumemusic_player_StreamSource_readBlock(
    mut env: JNIEnv,
    _this: JObject,
    handle: JString,
    offset: jlong,
) -> jbyteArray {
    let Ok(start) = usize::try_from(offset) else {
        return std::ptr::null_mut();
    };
    let Ok(id) = env.get_string(&handle).map(String::from) else {
        return std::ptr::null_mut();
    };
    let Some(data) = tauri::async_runtime::block_on(read(&id, start)) else {
        return std::ptr::null_mut();
    };
    env.byte_array_from_slice(&data)
        .map(|bytes| bytes.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub extern "system" fn Java_com_lumemusic_player_StreamSource_closeStream(
    mut env: JNIEnv,
    _this: JObject,
    handle: JString,
) {
    if let Ok(id) = env.get_string(&handle).map(String::from) {
        close(&id);
    }
}
