//! MediaDataSource calls us on Android's extractor threads, not the UI thread.
//! Only the opaque session id and the requested offset cross JNI.
use super::{Audio, Session, Streams, BLOCK};
use jni::{
    objects::{JObject, JString},
    sys::{jbyteArray, jlong},
    JNIEnv,
};
use std::sync::{Arc, OnceLock};
use tokio::sync::{watch, Mutex};

fn streams() -> &'static Streams {
    static STREAMS: OnceLock<Streams> = OnceLock::new();
    STREAMS.get_or_init(Streams::default)
}

pub(crate) async fn open(id: &str, url: String) -> Result<usize, String> {
    let audio = tokio::time::timeout(std::time::Duration::from_secs(8), Audio::open(url))
        .await
        .map_err(|_| "音频响应头超时")??;
    let len = audio.len;
    let mut map = streams().0.lock().map_err(|_| "播放会话不可用")?;
    if map.len() >= 6 || map.contains_key(id) {
        return Err("播放会话已存在或数量过多".into());
    }
    map.insert(
        id.to_owned(),
        Arc::new(Session {
            created: std::time::Instant::now(),
            data: Mutex::new(Some(audio)),
            stop: watch::channel(false).0,
        }),
    );
    Ok(len)
}

pub(crate) fn close(id: &str) {
    streams().close(id);
}

async fn read(id: &str, start: usize) -> Option<Vec<u8>> {
    let session = streams().get(id)?;
    session
        .run(10, async {
            let mut data = session.data.lock().await;
            let audio = data.as_mut().ok_or("音频未就绪")?;
            if start >= audio.len {
                return Err("读取位置超出音频长度".into());
            }
            audio.part(start, (start + BLOCK).min(audio.len)).await
        })
        .await
        .ok()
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
