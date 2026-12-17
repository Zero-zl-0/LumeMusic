import { timed } from '../core/source-engine/types'
import { ios } from './platform'
interface Deck {
  el: HTMLAudioElement
  gain?: GainNode
  url: string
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
    try {
      // WebKit suspends AudioContext when an iPhone app enters the background.
      // Keep iOS on the native HTMLAudioElement route so the media element can
      // keep playing under UIBackgroundModes=audio; other platforms retain the
      // Web Audio graph for fades and the visualizer.
      if (!ios && !this.context && typeof AudioContext !== 'undefined') {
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
    deck.el.onended = null
    deck.el.onerror = null
    deck.el.pause()
    deck.el.removeAttribute('src')
    deck.el.load()
    deck.gain?.disconnect()
    URL.revokeObjectURL(deck.url)
  }
  pause() {
    this.active?.el.pause()
    this.discard(this.fading)
    this.fading = undefined
  }
  async resume() {
    this.wake()
    await this.element?.play()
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
      // requestAnimationFrame is suspended in the background on iOS, so a
      // JS-driven fade would leave the next background track stuck at 0.
      deck.el.volume = to * this.volume
    }
  }
  async load(
    blob: Blob,
    signal: AbortSignal,
    position: () => number,
    crossfade: number,
    expected: number,
    allowPreview: boolean,
  ) {
    signal.throwIfAborted()
    const url = URL.createObjectURL(blob)
    const el = new Audio()
    const deck: Deck = { el, url }
    try {
      await timed(
        () =>
          new Promise<void>((resolve, reject) => {
            el.preload = 'auto'
            el.oncanplay = () => resolve()
            el.onerror = () => reject(new Error('音频解码失败或格式不受支持'))
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            el.src = url
          }),
        12000,
      )
      signal.throwIfAborted()
      el.oncanplay = null
      el.onerror = null
      if (!Number.isFinite(el.duration) || !el.duration) throw new Error('无法读取音频时长')
      if (!allowPreview && expected > 35 && el.duration < expected - 3)
        throw new Error('音频仅含试听片段')
      if (this.context && this.master) {
        const gain = this.context.createGain()
        gain.gain.value = 0
        this.context.createMediaElementSource(el).connect(gain)
        gain.connect(this.master)
        deck.gain = gain
      } else el.volume = 0
      el.currentTime = Math.min(position(), Math.max(0, el.duration - 0.1))
      await timed(() => el.play(), 6000)
      signal.throwIfAborted()
      this.discard(this.fading)
      const old = this.active
      this.active = deck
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
    }
  }
}
