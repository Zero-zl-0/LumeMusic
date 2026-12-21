import { invoke } from '@tauri-apps/api/core'
import { z } from 'zod'
import { log } from '../core/diagnostics'
import { message, platforms, songSchema, type Track } from '../core/source-engine/types'
import type { PlayMode } from '../core/playback'
import { ios, mobile } from './platform'
import { requestId } from './request'

export interface NativeSpec {
  track: Track
  preview: boolean
  after?: string
  fade?: number
  whole?: boolean
}

export interface NativeInput {
  kind: 'native'
  id: string
  release: () => void
}

const snapshot = z.object({
  id: z.string(),
  after: z.string(),
  revision: z.number(),
  duration: z.number().positive(),
  position: z.number().nonnegative(),
  playing: z.boolean(),
  ended: z.boolean(),
  problem: z.enum(['', 'decode', 'stream', 'stalled', 'reset']),
})
const issues = {
  decode: '原生音频解码中断',
  stream: '音频分段传输中断',
  stalled: '音频播放进度未推进',
  reset: '系统音频服务已重置',
}
const interruptions = {
  unplug: '音频输出设备断开，暂停播放',
  transient: '暂时失去音频焦点，暂停播放',
  gain: '重新获得音频焦点，尝试恢复播放',
  loss: '音频焦点已转移，暂停播放',
}
const interruption = z.object({ reason: z.enum(['unplug', 'transient', 'gain', 'loss']) })
type Snapshot = z.infer<typeof snapshot>
type Action =
  | 'begin'
  | 'idle'
  | 'prepare'
  | 'append'
  | 'release'
  | 'start'
  | 'pause'
  | 'resume'
  | 'volume'
  | 'seek'
  | 'status'
  | 'loop'
  | 'restore'
  | 'queue'

function send(action: Action, id: string, args: Record<string, unknown> = {}) {
  return invoke<unknown>('mobile_audio', { command: { action, id, ...args } })
}

function report(error: unknown) {
  log('warn', 'playback', '原生播放控制失败', {}, error)
}

export function beginPlayback(title: string) {
  // Start the foreground service during the user's gesture, before resolving
  // remote URLs. Android can restrict service starts once the screen locks.
  if (mobile && !ios) void send('begin', requestId(), { title }).catch(report)
}

export function cancelPlaybackStart() {
  if (mobile && !ios) void send('idle', requestId()).catch(report)
}

export function rememberQueue(queue: Track[], mode: PlayMode) {
  if (!mobile || ios) return
  // Kept only in service memory for Activity recreation, never written to disk.
  const data = JSON.stringify({ queue, mode })
  void send('queue', requestId(), { trackJson: data.length <= 1500000 ? data : '' }).catch(report)
}

const storedTrack = songSchema.extend({
  platform: z.enum([...platforms, 'local', 'studio']),
  id: z.string(),
  artist: z.string(),
  title: z.string(),
  cover: z.string().optional(),
})

export async function runningPlayback() {
  if (!mobile || ios) return
  try {
    const raw = await send('restore', requestId())
    if (!raw) return
    const { state, track, queue } = z
      .object({
        state: snapshot,
        track: z.string(),
        queue: z.string(),
      })
      .parse(raw)
    if (state.ended || state.problem) return
    const item = storedTrack.parse(JSON.parse(track))
    const saved = queue
      ? z
          .object({
            queue: z.array(storedTrack),
            mode: z.enum(['loop', 'repeat', 'shuffle']),
          })
          .safeParse(JSON.parse(queue))
      : undefined
    const input: NativeInput = {
      kind: 'native',
      id: state.id,
      release: () => void send('release', state.id).catch(report),
    }
    const context = saved?.success ? saved.data : undefined
    return { item, input, queue: context?.queue ?? [item], mode: context?.mode }
  } catch (error) {
    report(error)
  }
}

function encodePart(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('读取本地音频失败'))
    reader.readAsDataURL(blob)
  })
}

// Online data stays on the native side. Only IndexedDB files and generated
// tracks need to cross IPC, in bounded chunks rather than one giant message.
export async function prepareMobile(
  source: string | Blob,
  signal: AbortSignal,
  spec: NativeSpec,
): Promise<NativeInput> {
  const { track, preview, after, fade, whole } = spec
  signal.throwIfAborted()
  const id = requestId()
  const release = () => void send('release', id).catch(report)
  const cancel = () => {
    void invoke('cancel_request', { id }).catch(report)
    if (!ios) release()
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    if (source instanceof Blob) {
      if (source.size > 512 * 1024 * 1024) throw new Error('本地音频超出大小限制')
      if (!source.size) throw new Error('本地音频为空')
      const size = 384 * 1024
      for (let offset = 0; offset < source.size; offset += size) {
        signal.throwIfAborted()
        const chunk = await encodePart(source.slice(offset, offset + size))
        signal.throwIfAborted()
        await send('append', id, { offset, chunk })
      }
    }
    signal.throwIfAborted()
    await send('prepare', id, {
      url: typeof source === 'string' ? source : undefined,
      whole,
      trackJson: ios ? undefined : JSON.stringify(track),
      after,
      fade,
      title: track.title,
      artist: track.artist,
      album: track.album,
      expected: track.duration,
      preview,
    })
    signal.throwIfAborted()
    return { kind: 'native', id, release }
  } catch (error) {
    release()
    signal.throwIfAborted()
    if (
      !ios &&
      !whole &&
      typeof source === 'string' &&
      /解码|分段|原生音频响应超时|音频时长/.test(message(error))
    ) {
      log('warn', 'playback', 'Android 分段解码不可用，切换整首缓冲', {}, error)
      return prepareMobile(source, signal, { ...spec, whole: true })
    }
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

// Extrapolate for lyrics and the scrubber between native updates. Resync on
// commands, interruption, foreground entry and occasional foreground reads.
export class MobilePlayback {
  readonly id: string
  readonly src: string
  readonly duration: number
  private anchor = performance.now()
  private offset = 0
  revision = 0
  paused = true
  ended = false
  error?: Error
  onended?: () => void
  onerror?: () => void
  onstate?: () => void

  constructor(info: Snapshot) {
    this.id = info.id
    this.src = 'mobile-audio:' + info.id
    this.duration = info.duration
    this.update(info)
  }

  get currentTime() {
    const delta = this.paused ? 0 : (performance.now() - this.anchor) / 1000
    return Math.min(this.duration, this.offset + delta)
  }

  update(info: Snapshot) {
    if (info.revision <= this.revision) return
    this.revision = info.revision
    if (info.id !== this.id) {
      if (info.after === this.id && !this.ended) {
        log('debug', 'playback', '原生播放器已衔接下一首', { elapsed: info.position * 1000 })
        this.ended = this.paused = true
        this.onended?.()
      }
      return
    }
    const wasEnded = this.ended
    const wasPaused = this.paused
    this.offset = info.position
    this.anchor = performance.now()
    this.paused = !info.playing
    this.ended = info.ended
    if (info.problem && !this.error) {
      this.error = new Error(issues[info.problem])
      this.onerror?.()
    } else if (this.ended && !wasEnded) this.onended?.()
    else if (wasPaused !== this.paused || this.paused) this.onstate?.()
  }
}

export class MobileAudioOutput {
  element?: MobilePlayback
  private volume = 0.68
  private bound = false
  private chain = Promise.resolve()
  private pendingStart?: string

  private bind() {
    if (this.bound) return
    this.bound = true
    window.addEventListener('lume-audio-interruption', (event) => {
      if (!(event instanceof CustomEvent)) return
      const info = interruption.safeParse(event.detail as unknown)
      if (info.success) log('debug', 'playback', interruptions[info.data.reason])
    })
    window.addEventListener('lume-audio-state', (event) => {
      if (!(event instanceof CustomEvent)) return
      const info = snapshot.safeParse(event.detail as unknown)
      if (info.success && info.data.id !== this.pendingStart) this.element?.update(info.data)
    })
    let refreshing = false
    const refresh = () => {
      if (document.hidden || !this.element || this.pendingStart || refreshing) return
      refreshing = true
      void this.control('status')
        .catch(report)
        .finally(() => {
          refreshing = false
        })
    }
    document.addEventListener('visibilitychange', refresh)
    window.setInterval(refresh, 2500)
  }

  private enqueue<T>(work: () => Promise<T>) {
    const result = this.chain.then(work)
    this.chain = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  async start(
    input: NativeInput,
    signal: AbortSignal,
    position: () => number,
    fade: number,
  ): Promise<MobilePlayback> {
    this.bind()
    try {
      return await this.enqueue(async () => {
        signal.throwIfAborted()
        this.pendingStart = input.id
        try {
          const info = snapshot.parse(
            await send('start', input.id, {
              position: position(),
              fade,
              volume: this.volume,
            }),
          )
          if (signal.aborted) {
            await send('pause', input.id)
            signal.throwIfAborted()
          }
          if (info.id !== input.id) throw new Error('原生音频启动失败')
          if (info.problem) throw new Error(issues[info.problem])
          const next = new MobilePlayback(info)
          this.element = next
          return next
        } finally {
          this.pendingStart = undefined
        }
      })
    } catch (error) {
      input.release()
      throw error
    }
  }

  private control(action: 'status' | 'pause' | 'resume' | 'volume' | 'seek' | 'loop', value?: number) {
    const active = this.element
    return this.enqueue(async () => {
      if (!active || this.element !== active) return
      const response = await send(action, active.id, {
        position: action === 'seek' ? value : undefined,
        volume: action === 'volume' ? value : undefined,
        looping: action === 'loop' ? Boolean(value) : undefined,
      })
      if (!response && action !== 'resume') return
      const info = snapshot.parse(response)
      // A cancelled start can have replaced the previous native item while
      // the interface still displays it. Reopen that item on an explicit resume.
      if (action === 'resume' && info.id !== active.id && (active.ended || info.after !== active.id))
        throw new Error('原生音频恢复失败')
      active.update(info)
    })
  }

  setLoop(enabled: boolean) {
    void this.control('loop', Number(enabled)).catch(report)
  }
  setVolume(value: number) {
    this.volume = value
    if (this.element) void this.control('volume', value).catch(report)
  }
  seek(seconds: number) {
    void this.control('seek', seconds).catch(report)
  }
  pause() {
    void this.control('pause').catch(report)
  }
  async resume(signal: AbortSignal) {
    signal.throwIfAborted()
    await this.control('resume')
    signal.throwIfAborted()
  }
}
