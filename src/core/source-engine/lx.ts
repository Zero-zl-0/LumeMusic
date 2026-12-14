import type { Platform, Quality, SongMeta } from './types'
export const lxCodes: Record<Platform, string> = { netease: 'wy', qq: 'tx', kugou: 'kg', kuwo: 'kw' }
export const lxQuality = (q: Quality) => (q === 'hires' ? 'flac24bit' : q)
export function musicInfo(t: SongMeta) {
  const n = Math.round(t.duration)
  const interval = String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
  const fields = t.details ?? {}
  const types = (['128k', '320k', 'flac', 'hires'] as const).flatMap((quality) => {
    const type = lxQuality(quality)
    const hash = fields.hashes?.[type]
    const size = fields.sizes?.[quality]
    if (!hash && !size) return []
    return [{ type, ...(hash ? { hash } : {}), ...(size ? { size } : {}) }]
  })
  return {
    songmid: t.platform === 'kugou' ? (fields.songId ?? t.id) : t.id,
    id: t.id,
    songId: fields.songId ?? t.id,
    mid: t.id,
    name: t.title,
    singer: t.artist,
    source: lxCodes[t.platform],
    albumName: t.album,
    albumId: (t.platform === 'qq' ? fields.albumMid : undefined) ?? fields.albumId ?? '',
    albumAudioId: fields.albumAudioId,
    albumMid: fields.albumMid ?? '',
    interval,
    _interval: t.duration,
    duration: t.duration,
    img: t.cover ?? '',
    hash: t.platform === 'kugou' ? t.id : undefined,
    types,
    _types: Object.fromEntries(types.map(({ type, ...data }) => [type, data])),
    typeUrl: {},
    strMediaMid: fields.mediaMid ?? t.id,
    ...(t.platform === 'kuwo' ? { rid: t.id } : {}),
  }
}

export function usesLX(code: string) {
  return (
    /\b(?:window|globalThis)\s*\.\s*lx\b|\bEVENT_NAMES\b/.test(code) ||
    !/\bmodule\s*\.\s*exports\b/.test(code)
  )
}
