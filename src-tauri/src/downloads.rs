use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use symphonia::core::{
    codecs::{DecoderOptions, CODEC_TYPE_AAC, CODEC_TYPE_FLAC, CODEC_TYPE_MP3, CODEC_TYPE_VORBIS},
    errors::Error as AudioError,
    io::MediaSourceStream,
    probe::Hint,
};
use tauri::{ipc::Channel, Manager};
#[cfg(desktop)]
use tauri::State;
#[cfg(desktop)]
use tauri::WebviewWindow;
use tokio::{io::AsyncWriteExt, sync::watch, time::timeout};

const LIMIT: u64 = 256 * 1024 * 1024;
const CANCELLED: &str = "下载已取消";

#[derive(Default)]
pub struct Downloads(Mutex<Option<(String, watch::Sender<bool>)>>);

#[derive(Deserialize, Copy, Clone)]
pub enum Quality {
    #[serde(rename = "128k")]
    Standard,
    #[serde(rename = "320k")]
    High,
    #[serde(rename = "flac")]
    Lossless,
    #[serde(rename = "hires")]
    HiRes,
}

#[derive(Deserialize)]
pub struct Request {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) artist: String,
    quality: Quality,
    pub(crate) duration: f64,
    pub(crate) url: String,
}

#[derive(Serialize, Clone)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
    checking: bool,
}

#[derive(Serialize)]
pub struct Saved {
    pub(crate) filename: String,
    pub(crate) format: String,
    pub(crate) bytes: u64,
    pub(crate) duration: f64,
}

#[cfg(desktop)]
fn owner(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅限主窗口".into());
    }
    Ok(())
}

#[cfg(desktop)]
fn destination(window: &WebviewWindow) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("LUME_TEST_DOWNLOAD_DIR") {
        return Ok(PathBuf::from(path).join("LumeMusic"));
    }
    Ok(window
        .app_handle()
        .path()
        .download_dir()
        .map_err(|_| "未找到系统下载目录")?
        .join("LumeMusic"))
}

#[cfg(mobile)]
pub(crate) fn mobile_destination(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map_err(|_| "未找到缓存目录".to_string())
        .map(|dir| dir.join("downloads"))
}
fn ensure_folder(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|_| "无法创建下载目录，请检查写入权限")?;
    if !fs::symlink_metadata(dir)
        .map_err(|_| "无法访问下载目录")?
        .is_dir()
    {
        return Err("下载目录无效".into());
    }
    Ok(())
}

#[tauri::command]
#[cfg(desktop)]
pub fn download_directory(window: WebviewWindow, open: bool) -> Result<String, String> {
    owner(&window)?;
    let dir = destination(&window)?;
    if open {
        ensure_folder(&dir)?;
        #[cfg(windows)]
        std::process::Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map_err(|_| "无法打开下载目录")?;
        #[cfg(not(windows))]
        return Err("请在文件管理器中打开下载目录".into());
    }
    Ok(dir.display().to_string())
}

#[tauri::command]
#[cfg(desktop)]
pub fn cancel_download(
    window: WebviewWindow,
    state: State<'_, Downloads>,
    id: String,
) -> Result<(), String> {
    owner(&window)?;
    cancel(&state, &id);
    Ok(())
}

pub(crate) fn cancel(state: &Downloads, id: &str) {
    if let Ok(guard) = state.0.lock() {
        if let Some((key, cancel)) = guard.as_ref() {
            if key == id {
                cancel.send_replace(true);
            }
        }
    }
}

fn clean(value: &str) -> String {
    let safe: String = value
        .chars()
        .filter(|c| !c.is_control() && !matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        .map(|c| if r#"<>:"/\|?*"#.contains(c) { ' ' } else { c })
        .take(44)
        .collect();
    let short = safe.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = short.trim_matches(['.', ' ']);
    if trimmed.is_empty()
        || matches!(
            trimmed
                .split('.')
                .next()
                .unwrap_or_default()
                .trim()
                .to_ascii_uppercase()
                .as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "CONOUT$"
                | "CONIN$"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
    {
        return "未知".into();
    }
    trimmed.to_owned()
}

struct Partial(PathBuf);
impl Drop for Partial {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn create_temp(dir: &Path, id: &str) -> Result<(Partial, File), String> {
    let path = dir.join(format!(".lume-{id}.part"));
    let f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|_| "无法写入下载目录，请检查磁盘空间和权限")?;
    Ok((Partial(path), f))
}

// std::fs::rename replaces existing files. MoveFileW instead creates the
// final name exclusively and also works on volumes without hard links.
#[cfg(windows)]
fn publish_new(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileW(from: *const u16, to: *const u16) -> i32;
    }
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let (src, dst) = (wide(from), wide(to));
    // SAFETY: both path buffers are valid and NUL-terminated until the call returns.
    if unsafe { MoveFileW(src.as_ptr(), dst.as_ptr()) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
#[cfg(not(windows))]
fn publish_new(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::hard_link(from, to)
}

fn publish(temp: &Partial, stem: &str, ext: &str) -> Result<String, String> {
    for n in 0..1000 {
        let suffix = if n == 0 {
            String::new()
        } else {
            format!(" ({n})")
        };
        let name = format!("{stem}{suffix}.{ext}");
        let dest = temp.0.with_file_name(&name);
        match publish_new(&temp.0, &dest) {
            Ok(()) => return Ok(name),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("保存失败，请检查目录权限或路径长度".into()),
        }
    }
    Err("下载目录的同名文件过多".into())
}

async fn transfer(
    dir: &Path,
    id: &str,
    url: String,
    channel: &Channel<Progress>,
) -> Result<(Partial, u64), String> {
    let mut response = crate::http_proxy::media_response(url)
        .await
        .map_err(|_| "无法连接音频服务器")?;
    if response.status().as_u16() != 200 {
        return Err(format!(
            "音源未返回完整文件（HTTP {}）",
            response.status().as_u16()
        ));
    }
    let total = response.content_length();
    if total.is_some_and(|n| n > LIMIT) {
        return Err("单曲超过 256 MiB 限制".into());
    }
    let (temp, file) = create_temp(dir, id)?;
    let mut out = tokio::io::BufWriter::with_capacity(128 * 1024, tokio::fs::File::from_std(file));
    let mut received = 0u64;
    let mut last = Instant::now();
    let report = |received, checking| {
        channel
            .send(Progress {
                received,
                total,
                checking,
            })
            .map_err(|_| "下载窗口已关闭")
    };
    report(0, false)?;
    while let Some(chunk) = timeout(Duration::from_secs(20), response.chunk())
        .await
        .map_err(|_| "下载等待超时")?
        .map_err(|_| "网络中断，请重试")?
    {
        received += chunk.len() as u64;
        if received > LIMIT {
            return Err("单曲超过 256 MiB 限制".into());
        }
        out.write_all(&chunk)
            .await
            .map_err(|_| "写入失败，请检查磁盘空间")?;
        if last.elapsed() >= Duration::from_millis(125) {
            report(received, false)?;
            last = Instant::now();
        }
    }
    if received < 1024 || total.is_some_and(|n| n != received) {
        return Err("文件为空或下载不完整".into());
    }
    out.flush().await.map_err(|_| "写入文件失败")?;
    out.get_ref().sync_all().await.map_err(|_| "保存文件失败")?;
    drop(out);
    report(received, true)?;
    Ok((temp, received))
}

struct AudioInfo {
    extension: &'static str,
    bits: u32,
    rate: u32,
    kbps: u32,
    seconds: f64,
}

impl AudioInfo {
    fn label(&self) -> String {
        if self.extension == "flac" {
            format!("FLAC {} bit · {} kHz", self.bits, self.rate as f64 / 1000.0)
        } else {
            format!("{} {} kbps", self.extension.to_ascii_uppercase(), self.kbps)
        }
    }
    fn verify(&self, expected: f64, quality: Quality) -> Result<(), String> {
        if self.seconds < 1.0
            || (expected == 0.0 && self.seconds <= 60.0)
            || (expected > 0.0 && (expected - self.seconds).abs() > 4.0_f64.max(expected * 0.02))
        {
            return Err(format!(
                "时长异常（实测 {:.0} 秒），可能是试听片段或其他版本",
                self.seconds
            ));
        }
        let flac = self.extension == "flac";
        let matches = match quality {
            Quality::HiRes => flac && self.bits >= 24,
            Quality::Lossless => flac && self.bits >= 16,
            Quality::High => !flac && (300..=340).contains(&self.kbps),
            Quality::Standard => !flac && (116..=145).contains(&self.kbps),
        };
        if !matches {
            return Err(format!("实际为 {}，与所选音质不符", self.label()));
        }
        Ok(())
    }
}

// Some FLAC streams have tags after the last audio frame. The demuxer
// includes them in the final CRC and drops that frame. Limit only its read
// view, never the saved file. This requires a STREAMINFO MD5 and the exact
// last frame number. Normal PCM checksum + sample count checks still run.
fn flac_audio_end(file: &mut File) -> Option<u64> {
    use std::io::{Seek, SeekFrom};
    let len = file.metadata().ok()?.len();
    file.rewind().ok()?;
    let mut header = [0u8; 42];
    file.read_exact(&mut header).ok()?;
    if &header[..4] != b"fLaC" || header[4] & 127 != 0 || header[26..].iter().all(|v| *v == 0) {
        return None;
    }
    let block = u64::from(u16::from_be_bytes([header[10], header[11]]));
    if block == 0 || header[8..10] != header[10..12] {
        return None;
    }
    let samples = u64::from_be_bytes(header[18..26].try_into().ok()?) & 0xf_ffff_ffff;
    let last = samples.checked_sub(1)? / block;
    let mut tail = vec![0; len.min(128 * 1024) as usize];
    file.seek(SeekFrom::End(-(tail.len() as i64))).ok()?;
    file.read_exact(&mut tail).ok()?;
    let skip = flac_trailer(&tail, last)?;
    Some(len - skip as u64)
}

fn flac_trailer(tail: &[u8], last: u64) -> Option<usize> {
    // In a fixed-block stream, the frame index is UTF-8 coded at byte 4.
    let offset = tail.windows(10).rposition(|w| {
        if w[0] != 0xff || w[1] != 0xf8 {
            return false;
        }
        let n = w[4].leading_ones() as usize;
        if n == 0 {
            return u64::from(w[4]) == last;
        }
        if !(2..=6).contains(&n) {
            return false;
        }
        let mut value = u64::from(w[4] & (0x7f >> n));
        for b in &w[5..4 + n] {
            if b & 0xc0 != 0x80 {
                return false;
            }
            value = (value << 6) | u64::from(b & 63);
        }
        value == last
    })?;
    let mut crc = 0u16;
    let mut end = None;
    for (i, byte) in tail.iter().enumerate().skip(offset) {
        crc ^= u16::from(*byte) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 {
                (crc << 1) ^ 0x8005
            } else {
                crc << 1
            };
        }
        if crc == 0 && i >= offset + 10 {
            end = Some(i + 1);
        }
    }
    let skip = tail.len() - end?;
    (1..=4096).contains(&skip).then_some(skip)
}

fn inspect(path: &Path, stop: &watch::Receiver<bool>) -> Result<AudioInfo, String> {
    let mut file = File::open(path).map_err(|_| "打开下载文件失败")?;
    let mut head = [0u8; 12];
    file.read_exact(&mut head).map_err(|_| "音频头不完整")?;
    let mp4 = &head[4..8] == b"ftyp";
    if !(mp4
        || head.starts_with(b"ID3")
        || head.starts_with(b"fLaC")
        || head.starts_with(b"OggS")
        || (head[0] == 0xff && head[1] & 0xe0 == 0xe0))
    {
        return Err("音源没有返回可识别的音频文件".into());
    }
    let bound = if head.starts_with(b"fLaC") {
        flac_audio_end(&mut file)
    } else {
        None
    };
    std::io::Seek::rewind(&mut file).map_err(|_| "读取音频失败")?;
    let media = match bound {
        Some(end) => MediaSourceStream::new(
            Box::new(symphonia::core::io::ReadOnlySource::new(file.take(end))),
            Default::default(),
        ),
        None => MediaSourceStream::new(Box::new(file), Default::default()),
    };
    let mut reader = symphonia::default::get_probe()
        .format(
            &Hint::new(),
            media,
            &Default::default(),
            &Default::default(),
        )
        .map_err(|_| "音频格式不支持或文件已损坏")?
        .format;
    let track = reader.default_track().ok_or("没有有效音轨")?;
    let id = track.id;
    let params = &track.codec_params;
    let extension = match params.codec {
        CODEC_TYPE_MP3 => "mp3",
        CODEC_TYPE_FLAC => "flac",
        CODEC_TYPE_AAC if mp4 => "m4a",
        CODEC_TYPE_AAC => "aac",
        CODEC_TYPE_VORBIS => "ogg",
        _ => return Err("音频编码不受支持".into()),
    };
    let bits = params.bits_per_sample.unwrap_or_default();
    let declared = params.n_frames;
    let mut decoder = symphonia::default::get_codecs()
        .make(params, &DecoderOptions { verify: true })
        .map_err(|_| "无法初始化音频解码器")?;
    let mut frames = 0u64;
    let mut rate = 0u32;
    let mut payload = 0u64;
    let start = Instant::now();
    loop {
        if *stop.borrow() {
            return Err(CANCELLED.into());
        }
        if start.elapsed() > Duration::from_secs(90) {
            return Err("音频校验超时".into());
        }
        let packet = match reader.next_packet() {
            Ok(p) => p,
            Err(AudioError::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => break,
            Err(_) => return Err("音频数据不完整".into()),
        };
        if packet.track_id() != id {
            continue;
        }
        payload += packet.data.len() as u64;
        let audio = decoder
            .decode(&packet)
            .map_err(|_| "音频解码失败，文件可能已损坏")?;
        if rate != 0 && rate != audio.spec().rate {
            return Err("音频采样率异常".into());
        }
        rate = audio.spec().rate;
        frames += audio.frames() as u64;
    }
    if rate == 0 || frames == 0 {
        return Err("音频没有有效数据".into());
    }
    if extension == "flac" && declared.is_some_and(|n| n != 0 && n != frames) {
        return Err(format!(
            "FLAC 音频不完整（{} / {} 采样帧）",
            frames,
            declared.unwrap_or_default()
        ));
    }
    let verified = decoder.finalize().verify_ok;
    if verified == Some(false) || (bound.is_some() && verified != Some(true)) {
        return Err("音频校验和不符，文件可能已损坏".into());
    }
    let seconds = frames as f64 / rate as f64;
    let kbps = (payload as f64 * 0.008 / seconds).round() as u32;
    Ok(AudioInfo {
        extension,
        bits,
        rate,
        kbps,
        seconds,
    })
}

async fn execute(
    dir: PathBuf,
    request: Request,
    progress: Channel<Progress>,
    mut stop: watch::Receiver<bool>,
) -> Result<Saved, String> {
    ensure_folder(&dir)?;
    let (temp, bytes) = tokio::select! {
        _=stop.changed()=>return Err(CANCELLED.into()),
        value=timeout(Duration::from_secs(300),transfer(&dir,&request.id,request.url,&progress))=>value.map_err(|_|"下载超时")??,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let info = inspect(&temp.0, &stop)?;
        info.verify(request.duration, request.quality)?;
        let label = info.label();
        let stem = format!(
            "{} - {} [{}]",
            clean(&request.artist),
            clean(&request.title),
            label
        );
        let cancelled = stop.borrow();
        if *cancelled {
            return Err(CANCELLED.to_owned());
        }
        let filename = publish(&temp, &stem, info.extension)?;
        Ok(Saved {
            filename,
            format: label,
            bytes,
            duration: info.seconds,
        })
    })
    .await
    .map_err(|_| "音频校验未完成")?
}

pub(crate) async fn perform(
    state: &Downloads,
    dir: PathBuf,
    request: Request,
    progress: Channel<Progress>,
) -> Result<Saved, String> {
    if request.id.len() != 36
        || !request
            .id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() || b == b'-')
        || !(0.0..=86400.0).contains(&request.duration)
    {
        return Err("下载参数无效".into());
    }
    let (tx, rx) = watch::channel(false);
    {
        let mut active = state.0.lock().map_err(|_| "下载状态异常")?;
        if active.is_some() {
            return Err("已有歌曲正在下载".into());
        }
        *active = Some((request.id.clone(), tx));
    }
    let result = execute(dir, request, progress, rx).await;
    *state.0.lock().map_err(|_| "下载状态异常")? = None;
    result
}

#[tauri::command]
#[cfg(desktop)]
pub async fn download_audio(
    window: WebviewWindow,
    state: State<'_, Downloads>,
    request: Request,
    progress: Channel<Progress>,
) -> Result<Saved, String> {
    owner(&window)?;
    let dir = destination(&window)?;
    perform(&state, dir, request, progress).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_crc_valid_last_frame_can_bound_flac_reads() {
        let mut tail = vec![
            255, 248, 121, 24, 224, 172, 159, 13, 103, 127, 0, 0, 0, 0, 0, 0, 81, 253,
        ];
        assert_eq!(flac_trailer(&tail, 2847), None);
        tail.extend_from_slice(b"metadata-footer");
        assert_eq!(flac_trailer(&tail, 2847), Some(15));
        assert_eq!(flac_trailer(&tail, 2846), None);
        tail[11] ^= 1;
        assert_eq!(flac_trailer(&tail, 2847), None);
    }
    #[test]
    fn windows_names_cannot_select_another_path() {
        for name in ["CON", "NUL.flac", "..", " Lpt1 .jpg", " / "] {
            assert_eq!(clean(name), "未知");
        }
        let name = clean(r#"../D:\media\track*?"<.>|"#);
        assert!(!name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|']));
        assert_eq!(clean("  不可思议\u{202e}  "), "不可思议");
    }
    #[test]
    fn quality_and_duration_are_measured_before_saving() {
        let mut info = AudioInfo {
            extension: "mp3",
            seconds: 205.0,
            bits: 0,
            kbps: 128,
            rate: 44100,
        };
        assert!(info.verify(206.0, Quality::Standard).is_ok());
        assert!(info.verify(206.0, Quality::High).is_err());
        info.kbps = 320;
        assert!(info.verify(206.0, Quality::High).is_ok());
        assert!(info.verify(206.0, Quality::Lossless).is_err());
        info.extension = "flac";
        info.bits = 16;
        assert!(info.verify(206.0, Quality::Lossless).is_ok());
        assert!(info.verify(206.0, Quality::HiRes).is_err());
        info.bits = 24;
        assert!(info.verify(206.0, Quality::HiRes).is_ok());
        info.seconds = 30.0;
        assert!(info.verify(206.0, Quality::HiRes).is_err());
        assert!(info.verify(0.0, Quality::HiRes).is_err());
    }
    #[test]
    fn publication_is_exclusive_and_partials_are_removed() {
        let folder = std::env::temp_dir().join(format!(
            "lume-audio-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&folder).unwrap();
        let original = folder.join("同名.mp3");
        fs::write(&original, b"original").unwrap();
        let (temp, f) = create_temp(&folder, "test").unwrap();
        drop(f);
        fs::write(&temp.0, b"second").unwrap();
        let saved = publish(&temp, "同名", "mp3").unwrap();
        drop(temp);
        assert_eq!(saved, "同名 (1).mp3");
        assert_eq!(fs::read(&original).unwrap(), b"original");
        assert_eq!(fs::read(folder.join(&saved)).unwrap(), b"second");
        let (bad, f) = create_temp(&folder, "bad").unwrap();
        drop(f);
        fs::write(&bad.0, b"<html>access denied</html>").unwrap();
        let (_tx, rx) = watch::channel(false);
        assert!(inspect(&bad.0, &rx).is_err());
        let bad_path = bad.0.clone();
        drop(bad);
        assert!(!bad_path.exists());
        fs::remove_file(original).unwrap();
        fs::remove_file(folder.join(saved)).unwrap();
        fs::remove_dir(folder).unwrap();
    }
}
