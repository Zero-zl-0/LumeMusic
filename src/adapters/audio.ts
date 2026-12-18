import { log } from '../core/diagnostics'
import { timed } from '../core/source-engine/types'
import { ios } from './platform'
import { type AudioInput, releaseInput } from './streaming'
class PreviewError extends Error {}
export class PlaybackStallError extends Error {
  constructor() {
    super('音频播放进度未推进')
  }
}

// WebKit may resolve play() with the clock still at zero. Confirm that the
// media clock moves before committing this deck or publishing Now Playing.
async function startAudio(el: HTMLAudioElement, signal: AbortSignal) {
  signal.throwIfAborted()
  const start = el.currentTime
  const interrupt = () => el.pause()
  signal.addEventListener('abort', interrupt, { once: true })
  try {
    await timed(() => el.play(), 6000)
    signal.throwIfAborted()
  } finally {
    signal.removeEventListener('abort', interrupt)
  }
  if (!ios) return
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: unknown) => {
      clearInterval(poll)
      clearTimeout(deadline)
      signal.removeEventListener('abort', cancel)
      el.removeEventListener('timeupdate', check)
      if (error) reject(error)
      else resolve()
    }
    const cancel = () => {
      el.pause()
      finish(signal.reason)
    }
    const inspect = (expired: boolean) => {
      if (el.error) finish(new Error('音频解码失败'))
      else if (el.paused && !el.ended) finish(new DOMException('播放被中断', 'AbortError'))
      else if (!el.seeking && (el.currentTime >= start + 0.12 || el.ended)) finish()
      else if (expired) finish(new PlaybackStallError())
    }
    const check = () => inspect(false)
    const poll = setInterval(check, 80)
    // Background timers may be delivered late, after playback has advanced.
    const deadline = setTimeout(() => inspect(true), 3500)
    signal.addEventListener('abort', cancel, { once: true })
    el.addEventListener('timeupdate', check)
    check()
  })
}

interface Deck {
  el: HTMLAudioElement
  gain?: GainNode
  release: () => void
  frame?: number
}
export class AudioOutput {
  private context?: AudioContext
  analyser?: AnalyserNode
  private active?: Deck
  private fading?: Deck
  private volume = 0.68
  private master?: GainNode
  wake() {
    if (ios) {
      // Set WebKit's session type before play(), never reactivate a native
      // session in response to metadata changes.
      try {
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
        if (session?.type === 'auto') session.type = 'playback'
      } catch (error) {
        log('debug', 'playback', '沿用 WebKit 默认音频会话', {}, error)
      }
      return
    }
    try {
      if (!this.context && typeof AudioContext !== 'undefined') {
        const ctx = new AudioContext()
        const master = ctx.createGain()
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        master.gain.value = this.volume
        master.connect(analyser)
        analyser.connect(ctx.destination)
        this.context = ctx
        this.master = master
        this.analyser = analyser
      }
      if (this.context?.state === 'suspended') void this.context.resume()
    } catch {
      this.context = undefined
    }
  }
  get element() {
    return this.active?.el
  }
  setVolume(value: number) {
    this.volume = value
    if (this.master) this.master.gain.value = value
    else if (this.active) this.active.el.volume = value
  }
  private discard(deck?: Deck) {
    if (!deck) return
    if (deck.frame) cancelAnimationFrame(deck.frame)
    deck.el.oncanplay = null
    deck.el.onended = null
    deck.el.onerror = null
    deck.el.pause()
    deck.el.removeAttribute('src')
    deck.el.load()
    deck.gain?.disconnect()
    deck.release()
  }
  pause() {
    this.active?.el.pause()
    this.discard(this.fading)
    this.fading = undefined
  }
  async resume(signal: AbortSignal) {
    this.wake()
    const el = this.element
    if (!el) return
    if (el.ended) el.currentTime = 0
    await startAudio(el, signal)
  }
  seek(seconds: number) {
    if (this.element) this.element.currentTime = seconds
  }
  private fade(deck: Deck, from: number, to: number, seconds: number) {
    if (deck.frame) cancelAnimationFrame(deck.frame)
    if (this.context && deck.gain) {
      const now = this.context.currentTime
      const param = deck.gain.gain
      param.cancelScheduledValues(now)
      param.setValueAtTime(from, now)
      param.linearRampToValueAtTime(to, now + seconds)
    } else {
      // A suspended WebView may never deliver the next animation frame.
      deck.el.volume = to * this.volume
    }
  }
  async load(
    input: AudioInput,
    signal: AbortSignal,
    position: () => number,
    crossfade: number,
    expected: number,
    allowPreview: boolean,
  ) {
    const load = (source: AudioInput) =>
      this.loadInput(source, signal, position, crossfade, expected, allowPreview)
    if (input instanceof Blob) return load(input)
    signal.addEventListener('abort', input.release, { once: true })
    try {
      try {
        const deck = await load(input)
        return deck
      } catch (error) {
        if (signal.aborted || error instanceof PreviewError) throw error
        // WebKit and some Android WebViews cannot play a range-backed custom URI.
        log('warn', 'playback', '分段播放不可用，切换整首缓冲', {}, error)
        const full = await input.whole()
        input.release()
        return await load(full)
      }
    } catch (error) {
      releaseInput(input)
      throw error
    } finally {
      signal.removeEventListener('abort', input.release)
    }
  }
  private async loadInput(
    input: AudioInput,
    signal: AbortSignal,
    position: () => number,
    crossfade: number,
    expected: number,
    allowPreview: boolean,
  ) {
    signal.throwIfAborted()
    const file = input instanceof Blob
    const url = file ? URL.createObjectURL(input) : input.url
    const el = new Audio()
    // The wrapper retains a failed session so it can request the full file.
    const deck: Deck = {
      el,
      release: () => {
        if (file) URL.revokeObjectURL(url)
      },
    }
    let cancel: (() => void) | undefined
    try {
      if (!file && !ios) el.crossOrigin = 'anonymous'
      await timed(
        () =>
          new Promise<void>((resolve, reject) => {
            el.preload = 'auto'
            el.oncanplay = () => resolve()
            el.onerror = () => reject(new Error('音频解码失败或格式不受支持'))
            cancel = () => reject(signal.reason)
            signal.addEventListener('abort', cancel, { once: true })
            el.src = url
          }),
        file ? 12000 : 5000,
      )
      signal.throwIfAborted()
      el.oncanplay = null
      el.onerror = null
      if (!Number.isFinite(el.duration) || !el.duration) throw new Error('无法读取音频时长')
      if (!allowPreview && expected > 35 && el.duration < expected - 3)
        throw new PreviewError('音频仅含试听片段')
      if (this.context && this.master) {
        const gain = this.context.createGain()
        gain.gain.value = 0
        this.context.createMediaElementSource(el).connect(gain)
        gain.connect(this.master)
        deck.gain = gain
      } else el.volume = ios ? this.volume : 0
      const start = Math.min(position(), Math.max(0, el.duration - 0.1))
      if (start > 0) el.currentTime = start
      await startAudio(el, signal)
      signal.throwIfAborted()
      this.discard(this.fading)
      const old = this.active
      if (!file) deck.release = input.release
      this.active = deck
      if (ios) {
        // An iPhone may ignore per-element volume changes. Release the old
        // element immediately instead of leaving two decks playing together.
        this.discard(old)
        this.fading = undefined
        return el
      }
      this.fading = old
      const seconds = old && !old.el.paused ? Math.max(0.025, crossfade) : 0.08
      this.fade(deck, 0, 1, seconds)
      if (old) {
        this.fade(old, old.gain?.gain.value ?? 1, 0, seconds)
        old.el.onended = null
        old.el.onerror = null
        setTimeout(
          () => {
            if (this.fading === old) {
              this.discard(old)
              this.fading = undefined
            }
          },
          seconds * 1000 + 50,
        )
      }
      return el
    } catch (error) {
      this.discard(deck)
      throw error
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel)
    }
  }
}
