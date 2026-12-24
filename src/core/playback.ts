import { z } from 'zod'
import { keyOf, platforms, songSchema, type Track } from './source-engine/types'

export type PlayMode = 'loop' | 'repeat' | 'shuffle'

export const storedTrack = songSchema.extend({
  platform: z.enum([...platforms, 'local', 'studio']),
  id: z.string().min(1),
  artist: z.string(),
  title: z.string(),
  cover: z.string().optional(),
})
const playbackPoint = z.object({
  id: z.string(),
  position: z.number().nonnegative(),
  duration: z.number().nonnegative(),
  mode: z.enum(['loop', 'repeat', 'shuffle']),
  cover: z.string().optional(),
})
export type PlaybackPoint = z.infer<typeof playbackPoint>

export function readPlayback(saved: { point: unknown; queue: unknown }, local: Track[]) {
  const point = playbackPoint.safeParse(saved.point)
  if (!point.success || !Array.isArray(saved.queue)) return
  const localIds = new Set(local.map(keyOf))
  const queue = saved.queue.flatMap((item) => {
    const song = storedTrack.safeParse(item)
    if (!song.success || (song.data.platform === 'local' && !localIds.has(keyOf(song.data)))) return []
    return [song.data]
  })
  const { id, position, mode, cover } = point.data
  const current = queue.find((song) => keyOf(song) === id)
  if (!current) return
  const duration = point.data.duration || current.duration
  return {
    current,
    queue,
    duration,
    mode,
    cover: cover || current.cover,
    position: position < duration - 0.5 ? position : 0,
  }
}

export const playModes: PlayMode[] = ['loop', 'repeat', 'shuffle']

export const modeName: Record<PlayMode, string> = {
  loop: '列表循环',
  repeat: '单曲循环',
  shuffle: '随机播放',
}

export function nextMode(mode: PlayMode): PlayMode {
  return playModes[(playModes.indexOf(mode) + 1) % playModes.length]
}

// Queue slot to play after `index`: single loop repeats on automatic advances,
// shuffle jumps randomly, list loop moves by direction and wraps around.
export function advance(
  index: number,
  length: number,
  mode: PlayMode,
  direction: number,
  auto: boolean,
  random: () => number = Math.random,
) {
  if (length <= 0) return -1
  if (index < 0 || index >= length) {
    if (mode === 'shuffle' && length > 1) return Math.floor(random() * length)
    return direction < 0 ? length - 1 : 0
  }
  if (mode === 'repeat' && auto) return index
  if (mode === 'shuffle' && length > 1) {
    const step = 1 + Math.min(length - 2, Math.floor(random() * (length - 1)))
    return (index + step) % length
  }
  return (index + direction + length) % length
}
