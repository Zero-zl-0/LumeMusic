import {
  message,
  qualities,
  streamSchema,
  type ISourcePlugin,
  type Platform,
  type Quality,
  type SongMeta,
  type SourceMeta,
} from './source-engine/types'

export type Progress = { received: number; total: number | null; checking: boolean }
export type SavedFile = { filename: string; format: string; bytes: number; duration: number }
export type DownloadRequest = { id: string; song: SongMeta; quality: Quality }
export type SaveAudio = (
  request: DownloadRequest,
  url: string,
  signal: AbortSignal,
  report: (p: Progress) => void,
) => Promise<SavedFile>

export function downloadLevels(platform: Platform, sources: SourceMeta[]) {
  return qualities.filter((q) =>
    sources.some((m) => m.protocol === 'lx' && m.abilities?.[platform]?.includes(q)),
  )
}

export async function download(
  request: DownloadRequest,
  enabled: () => ISourcePlugin[],
  save: SaveAudio,
  signal: AbortSignal,
  report: (name: string, progress?: Progress) => void,
) {
  const { song, quality } = request
  const attempts = enabled()
    .filter((s) => downloadLevels(song.platform, [s.meta]).includes(quality))
    .map(({ meta }) => ({ meta, retry: false }))
  const deadline = Date.now() + 20000
  const schedule = (meta: SourceMeta, retry: boolean) => {
    if (!retry && Date.now() < deadline) attempts.push({ meta, retry: true })
  }
  const failures = new Set<string>()
  for (const { meta, retry } of attempts) {
    signal.throwIfAborted()
    if (retry) {
      if (Date.now() >= deadline) break
      report(meta.name + ' · 重试中')
      await new Promise((resolve) => setTimeout(resolve, 800))
      signal.throwIfAborted()
    }
    const source = enabled().find(
      (s) => s.meta.id === meta.id && downloadLevels(song.platform, [s.meta]).includes(quality),
    )
    if (!source) continue
    report(meta.name)
    // Only pass the selected platform ID and tier to LX. Playback fallback can
    // change either one and is intentionally independent of downloads.
    const stream = await source
      .getMusicUrl(song, quality, signal)
      .then((s) => streamSchema.safeParse(s))
      .catch(() => undefined)
    signal.throwIfAborted()
    if (!stream?.success) {
      if (!stream) schedule(meta, retry)
      failures.add('音源未提供该音质的有效链接')
      continue
    }
    const { url, quality: returned, preview, downloadable, duration } = stream.data
    if (downloadable === false) {
      failures.add('该音源不允许下载')
      continue
    }
    if (
      preview ||
      (duration !== undefined &&
        duration > 0 &&
        (song.duration > 0 ? duration < song.duration - 4 : duration <= 60))
    ) {
      failures.add('音源仅提供试听片段')
      continue
    }
    if (returned !== quality) {
      failures.add('音源返回了其他音质')
      continue
    }
    if (!enabled().some((s) => s.meta.id === meta.id)) continue
    try {
      const result = await save(
        { ...request, song: { ...song, duration: song.duration || duration || 0 } },
        url,
        signal,
        (p) => report(meta.name, p),
      )
      return { result, source: meta.name }
    } catch (error) {
      signal.throwIfAborted()
      const reason = message(error)
        .replace(/https?:\S+/gi, '[链接]')
        .slice(0, 120)
      if (/磁盘|目录|写入|保存失败/.test(reason)) throw new Error(reason)
      if (/网络中断|下载等待超时|无法连接|HTTP 5\d\d/.test(reason)) schedule(meta, retry)
      failures.add(reason)
    }
  }
  signal.throwIfAborted()
  throw new Error([...failures].join(' · ') || '请先启用支持此平台和音质的洛雪音源')
}
