import { invoke } from '@tauri-apps/api/core'
import { https, keyOf, type Platform, type Track } from '../core/source-engine/types'
import type { Playlist } from '../core/playlist/importer'
import type { Recommendation } from './official'
import { z } from 'zod'

const row = z.object({
  id: z.string().regex(/^[1-9]\d{0,19}$/),
  title: z.string().trim().min(1).max(256),
  cover: z.string().nullish().catch(undefined),
  author: z.string().max(128).optional().catch(undefined),
  trackCount: z.coerce.number().int().positive().optional().catch(undefined),
  playCount: z.coerce.number().int().positive().optional().catch(undefined),
})
export function personalCards(platform: Platform, raw: unknown) {
  if (!Array.isArray(raw)) throw new Error('账号推荐格式异常')
  const items = new Map<string, Recommendation>()
  for (const value of raw) {
    const parsed = row.safeParse(value)
    if (!parsed.success || items.has(parsed.data.id)) continue
    const item = parsed.data
    const url = https.safeParse(
      item.cover
        ?.replace(/^http:/, 'https:')
        .replace(/^\/\//, 'https://')
        .replace('{size}', '400'),
    )
    items.set(item.id, { ...item, platform, cover: url.success ? url.data : undefined })
    if (items.size === 12) break
  }
  return [...items.values()]
}

export async function personalRecommendations(platform: Platform) {
  const raw = await invoke<string>('platform_daily', { platform, playlists: true })
  return personalCards(platform, JSON.parse(raw))
}

// Only playlists actually synchronized in this session may seed local mixes.
export function accountMixes(
  platform: Platform,
  ids: readonly string[] | undefined,
  library: Playlist[],
): Playlist[] {
  if (!ids?.length) return []
  const unique = new Map<string, Track>()
  const allowed = new Set(ids)
  for (const list of library) {
    if (!allowed.has(list.id)) continue
    for (const song of list.tracks) if (song.platform === platform) unique.set(keyOf(song), song)
  }
  const tracks = [...unique.values()]
  if (!tracks.length) return []
  const artists = new Map<string, Track[]>()
  for (const song of tracks) {
    const group = artists.get(song.artist) ?? []
    group.push(song)
    artists.set(song.artist, group)
  }
  const groups = [...artists.values()].sort((a, b) => b.length - a.length)
  const picks = groups.flatMap((group) => group.slice(0, 1)).slice(0, 30)
  const mixes: Playlist[] = []
  if (groups.length > 1) mixes.push({ id: 'variety', title: '收藏漫游', tracks: picks })
  for (const group of groups) {
    if (group.length < 2 && mixes.length) break
    mixes.push({
      id: encodeURIComponent(group[0].artist),
      title: group[0].artist + ' · 精选',
      tracks: group.slice(0, 30),
    })
    if (mixes.length >= 12) break
  }
  return mixes
}
