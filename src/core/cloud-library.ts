import { z } from 'zod'
import { keyOf, songSchema, type Track } from './source-engine/types'
import type { Playlist } from './playlist/importer'

export interface Collection {
  playlists: Playlist[]
  history: Track[]
  favorites: Track[]
  searches: string[]
  hiddenSyncedLists: string[]
}
export const emptyCollection = (): Collection => ({
  playlists: [],
  history: [],
  favorites: [],
  searches: [],
  hiddenSyncedLists: [],
})

// Only allow catalogue metadata. Never transfer native file IDs, scripts or player state.
const song = z.union([
  songSchema,
  songSchema.extend({
    platform: z.literal('studio'),
    cover: z
      .string()
      .regex(/^\/(?:moon|[0-9]+)\.jpg$/)
      .optional(),
  }),
])
const id = z
  .string()
  .min(1)
  .max(1024)
  .refine((v) => v !== 'local')
const schema = z.object({
  playlists: z.array(z.object({ id, title: z.string().max(1024), tracks: z.array(song) })),
  history: z.array(song).max(200),
  favorites: z.array(song),
  searches: z.array(z.string().max(100)).max(20),
  hiddenSyncedLists: z.array(id),
})
export function validateCollection(data: unknown): Collection {
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw Error('资料库格式不兼容，已停止同步并保留原数据')
  return parsed.data
}
const online = (t: Track) => t.platform !== 'local'
export function snapshot(c: Collection): Collection {
  return {
    playlists: c.playlists
      .filter((p) => p.id !== 'local')
      .map(({ id, title, tracks }) => ({ id, title, tracks: tracks.filter(online) })),
    history: c.history.filter(online),
    favorites: c.favorites.filter(online),
    searches: c.searches,
    hiddenSyncedLists: c.hiddenSyncedLists,
  }
}

export function withLocal(data: Collection, device: Collection): Collection {
  const restore = (items: Track[], old: Track[]) => {
    const result = items.slice()
    old.forEach((t, i) => {
      if (!online(t)) result.splice(i, 0, t)
    })
    return result
  }
  const old = new Map(device.playlists.map((p) => [p.id, p]))
  return {
    ...data,
    playlists: data.playlists.map((p) => ({
      ...p,
      tracks: restore(p.tracks, old.get(p.id)?.tracks ?? []),
    })),
    history: restore(data.history, device.history).slice(0, 200),
    favorites: restore(data.favorites, device.favorites),
  }
}
export function equal(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}

// Three-way merge. Absence only means removal if the ID existed in the shared base.
function combine<T>(
  base: T[],
  local: T[],
  other: T[],
  key: (v: T) => string,
  edit?: (b: T | undefined, l: T, r: T) => T,
) {
  if (equal(local, base)) return other
  if (equal(other, base) || equal(local, other)) return local
  const index = (items: T[]) => new Map(items.map((v) => [key(v), v]))
  const b = index(base),
    l = index(local),
    r = index(other)
  const out: T[] = []
  const reordered = !equal(
    [...l.keys()].filter((k) => b.has(k)),
    [...b.keys()].filter((k) => l.has(k)),
  )
  const order = new Set([...l.keys()].filter((k) => !b.has(k)))
  for (const k of r.keys()) if (!b.has(k)) order.add(k)
  for (const k of (reordered ? l : r).keys()) order.add(k)
  for (const k of b.keys()) order.add(k)
  for (const k of order) {
    const before = b.get(k),
      a = l.get(k),
      c = r.get(k)
    if (a !== undefined && c !== undefined) {
      out.push(edit ? edit(before, a, c) : equal(a, before) ? c : a)
    } else {
      const keep = a ?? c
      if (keep !== undefined && (before === undefined || (edit && !equal(keep, before)))) out.push(keep)
    }
  }
  return out
}
export function mergeCollection(b: Collection, l: Collection, r: Collection): Collection {
  const str = (v: string) => v
  const playlists = combine(
    b.playlists,
    l.playlists,
    r.playlists,
    (p) => p.id,
    (old, a, c) => ({
      id: a.id,
      title: a.title === old?.title ? c.title : a.title,
      tracks: combine(old?.tracks ?? [], a.tracks, c.tracks, keyOf),
    }),
  )
  const shown = new Set(playlists.map((p) => p.id))
  return {
    playlists,
    favorites: combine(b.favorites, l.favorites, r.favorites, keyOf),
    history: combine(b.history, l.history, r.history, keyOf).slice(0, 200),
    searches: combine(b.searches, l.searches, r.searches, (v) =>
      v.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' '),
    ).slice(0, 20),
    hiddenSyncedLists: combine(
      b.hiddenSyncedLists,
      l.hiddenSyncedLists,
      r.hiddenSyncedLists,
      str,
    ).filter((id) => !shown.has(id)),
  }
}
