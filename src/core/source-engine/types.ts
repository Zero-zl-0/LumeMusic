import { z } from 'zod'
export const platforms = ['netease', 'qq', 'kugou', 'kuwo'] as const
export const names = { netease: '网易云音乐', qq: 'QQ 音乐', kugou: '酷狗音乐', kuwo: '酷我音乐' }
export const qualities = ['hires', 'flac', '320k', '128k'] as const
export type Platform = (typeof platforms)[number]
export type Quality = (typeof qualities)[number]
export const https = z
  .string()
  .max(16384)
  .url()
  .refine((value) => {
    try {
      const u = new URL(value)
      return u.protocol === 'https:' && !u.username && !u.password && !u.port
    } catch {
      return false
    }
  }, '需要 HTTPS 链接')
const label = z.string().trim().min(1).max(256)
const artistSchema = z.object({
  name: label,
  id: label.optional(),
  avatar: https.optional(),
})
export type Artist = z.infer<typeof artistSchema>
export const metaSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/i),
  name: label,
  author: label,
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/),
  homepage: https,
  supportedPlatforms: z.array(z.enum(platforms)).min(1).max(4),
  qualities: z.array(z.enum(qualities)).min(1).max(4),
})
export const lxMetaSchema = metaSchema.extend({
  protocol: z.literal('lx'),
  version: label,
  homepage: z.string().max(1024),
  abilities: z.partialRecord(z.enum(platforms), z.array(z.enum(qualities)).min(1).max(4)),
})
export const songSchema = z.object({
  id: label,
  title: label,
  artist: label,
  album: z.string().max(512).default(''),
  platform: z.enum(platforms),
  duration: z.number().min(0).max(86400),
  cover: https.optional(),
  vip: z.boolean().optional(),
  details: z
    .object({
      artists: z.array(artistSchema).max(128).optional(),
      songId: label.optional(),
      albumAudioId: label.optional(),
      albumId: label.optional(),
      albumMid: label.optional(),
      mediaMid: label.optional(),
      sizes: z.partialRecord(z.enum(qualities), z.string().max(32)).optional(),
      hashes: z.record(z.string().max(20), label).optional(),
    })
    .optional(),
  preview: z.boolean().optional(),
  sourceId: label.optional(),
})
export const streamSchema = z.object({
  url: https,
  quality: z.enum(qualities),
  downloadable: z.boolean().optional(),
  preview: z.boolean().optional(),
  duration: z.number().nonnegative().optional(),
})
export const lyricSchema = z.object({
  original: z.string().max(1048576),
  translation: z.string().max(1048576).optional(),
  format: z.enum(['lrc', 'krc', 'yrc']).default('lrc'),
})
export type SourceMeta = z.infer<typeof metaSchema> & {
  protocol?: 'lx'
  abilities?: Partial<Record<Platform, Quality[]>>
}
export type SongMeta = z.infer<typeof songSchema>
export type Stream = z.infer<typeof streamSchema>
export type Lyrics = z.infer<typeof lyricSchema>
export interface Track extends Omit<SongMeta, 'platform'> {
  platform: Platform | 'studio' | 'local'
}
export interface Word {
  start: number
  end: number
  text: string
}
export interface Line {
  start: number
  end: number
  text: string
  translation?: string
  words: Word[]
}
export interface ISourcePlugin {
  meta: SourceMeta
  search(keyword: string, platform: Platform, page: number, limit: number): Promise<SongMeta[]>
  getMusicUrl(songMeta: SongMeta, quality: Quality, signal?: AbortSignal): Promise<Stream>
  getLyric(songMeta: SongMeta): Promise<Lyrics>
  getPic(songMeta: SongMeta): Promise<string>
}
export const requestSchema = z.object({
  url: https,
  method: z.enum(['GET', 'HEAD', 'POST']).optional(),
  headers: z.record(z.string().max(64), z.string().max(8192)).optional(),
  body: z.string().max(1048576).optional(),
  binary: z.boolean().optional(),
  timeoutMs: z.number().int().min(500).max(30000).optional(),
  maxBytes: z.number().positive().int().optional(),
})
export type HttpRequest = z.infer<typeof requestSchema>
export interface HttpReply {
  url: string
  status: number
  body: string
  headers: Record<string, string>
  binary: boolean
}
export type Http = (req: HttpRequest, signal?: AbortSignal) => Promise<HttpReply>
export type PluginRecord = {
  meta: SourceMeta
  code: string
  subscription?: string
  hash: string
  builtin?: boolean
}
export function keyOf(t: Track) {
  return [t.platform, t.sourceId ?? '', t.id].join(':')
}
export function remote(t: Track): t is SongMeta {
  return t.platform !== 'studio' && t.platform !== 'local'
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}
export const timed = async <T>(call: () => Promise<T>, ms = 12000): Promise<T> => {
  let id: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      call(),
      new Promise<never>((_, reject) => {
        id = setTimeout(() => reject(new Error('操作超时')), ms)
      }),
    ])
  } finally {
    clearTimeout(id)
  }
}
export async function retry<T>(call: () => Promise<T>, attempts = 3, signal?: AbortSignal): Promise<T> {
  for (let i = 1; ; i++) {
    signal?.throwIfAborted()
    try {
      return await call()
    } catch (error) {
      signal?.throwIfAborted()
      if (i >= attempts) throw error
      await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** (i - 1)))
    }
  }
}
