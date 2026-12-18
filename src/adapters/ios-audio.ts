import { invoke } from '@tauri-apps/api/core'
import { z } from 'zod'
import { log } from '../core/diagnostics'
import { type Track } from '../core/source-engine/types'
import { requestId } from './request'

export interface NativeSpec {
  track: Track
  preview: boolean
  after?: string
  fade?: number
}

export interface NativeInput {
  kind: 'ios'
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
  problem: z.enum(['', 'decode', 'stalled', 'reset']),
})
const issues = {
  decode: '原生音频解码中断',
  stalled: '音频播放进度未推进',
  reset: 'iOS 音频服务已重置',
}
type Snapshot = z.infer<typeof snapshot>
type Action =
  'prepare' | 'append' | 'release' | 'start' | 'pause' | 'resume' | 'volume' | 'seek' | 'status' | 'loop'

function send(action: Action, id: string, args: Record<string, unknown> = {}) {
  return invoke<unknown>('ios_audio', { command: { action, id, ...args } })
}

function report(error: unknown) {
  log('warn', 'playback', 'iOS 原生播放控制失败', {}, error)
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
export async function prepareIOS(
  source: string | Blob,
  signal: AbortSignal,
  { track, preview, after, fade }: NativeSpec,
): Promise<NativeInput> {
  signal.throwIfAborted()
  const id = requestId()
  const release = () => void send('release', id).catch(report)
  const cancel = () => void invoke('cancel_request', { id }).catch(report)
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
      after,
      fade,
      title: track.title,
      artist: track.artist,
      album: track.album,
      expected: track.duration,
      preview,
    })
    signal.throwIfAborted()
    return { kind: 'ios', id, release }
  } catch (error) {
    release()
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

// Extrapolate for lyrics and the scrubber between native updates. Resync on
// commands, interruption, foreground entry and occasional foreground reads.
export class IOSPlayback {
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
    this.src = 'ios-audio:' + info.id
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
        log('debug', 'playback', 'iOS 原生播放器已衔接下一首', { elapsed: info.position * 1000 })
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

export class IOSAudioOutput {
  element?: IOSPlayback
  private volume = 0.68
  private bound = false
  private chain = Promise.resolve()
  private pendingStart?: string

  private bind() {
    if (this.bound) return
    this.bound = true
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
  ): Promise<IOSPlayback> {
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
          const next = new IOSPlayback(info)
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
      const info = snapshot.parse(
        await send(action, active.id, {
          position: action === 'seek' ? value : undefined,
          volume: action === 'volume' ? value : undefined,
          looping: action === 'loop' ? Boolean(value) : undefined,
        }),
      )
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
