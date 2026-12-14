import { keyOf, names, remote, type Track, type Platform } from '../source-engine/types'
import type { Playlist } from './importer'
export const displayPlatform = (track: Track) =>
  remote(track) ? names[track.platform] : track.platform === 'local' ? '本地音乐' : 'LumeMusic'
export function appendUnique(list: Playlist, entries: Track[]) {
  const songs = new Map<string, Track>()
  for (const track of [...list.tracks, ...entries]) {
    const key = keyOf(track)
    if (!songs.has(key)) songs.set(key, track)
  }
  return { ...list, tracks: [...songs.values()] }
}
export function exportPlan(songs: Track[], target: Platform) {
  const eligible: Track[] = [],
    skipped: { track: Track; reason: string }[] = []
  const existing = new Set<string>()
  for (const track of songs) {
    let reason = ''
    if (track.platform !== target) reason = displayPlatform(track)
    else if (existing.has(track.id)) reason = '重复歌曲'
    else if (!track.title.trim() || !track.artist.trim()) reason = '歌曲信息不完整'
    if (reason) skipped.push({ track, reason })
    else {
      eligible.push(track)
      existing.add(track.id)
    }
  }
  const clean = (value: string) => value.replace(/[\r\n\t]+/g, ' ').trim()
  const text = eligible.map((t) => clean(t.title) + ' - ' + clean(t.artist)).join('\r\n')
  return { eligible, skipped, text }
}
