import { useEffect } from 'react'
import { Lock } from 'lucide-react'
import { create } from 'zustand'
import {
  captionChannel,
  captionWindow,
  type CaptionMode,
  type CaptionFrame,
  type CaptionRequest,
} from '../adapters/captions'
import { desktop, ios, mobile, syncLyricNotification } from '../adapters/platform'
import { lyricIndex } from '../core/lyrics'
import { keyOf } from '../core/source-engine/types'
import { notify, output, state, usePlayer } from '../store'

const useCaptionMode = create<{ mode: CaptionMode; busy: boolean }>(() => ({ mode: 'off', busy: false }))
async function changeMode(next: CaptionMode) {
  const { mode, busy } = useCaptionMode.getState()
  if (busy || next === mode) return
  if (mobile) {
    useCaptionMode.setState({ mode: next === 'off' ? 'off' : 'open', busy: false })
    return
  }
  useCaptionMode.setState({ busy: true })
  try {
    await captionWindow(
      next === 'off' ? 'hide' : next === 'locked' ? 'lock' : mode === 'locked' ? 'unlock' : 'show',
    )
    useCaptionMode.setState({ mode: next })
    if (next === 'locked') notify('桌面歌词已锁定，点击播放器的锁图标解锁')
  } catch (error) {
    if (String(error).includes('桌面歌词已关闭')) useCaptionMode.setState({ mode: 'off' })
    notify(error)
  } finally {
    useCaptionMode.setState({ busy: false })
  }
}

// Only the main window owns playback. Send just the visible line and its translation or preview.
export function useDesktopLyrics() {
  useEffect(() => {
    if (mobile) {
      let last = ''
      const send = () => {
        const { mode } = useCaptionMode.getState()
        if (mode === 'off') {
          if (last) {
            last = ''
            void syncLyricNotification(false, '').catch(() => undefined)
          }
          return
        }
        const { current, lyrics, position } = state()
        const line = lyrics[lyricIndex(lyrics, position * 1000)]
        const text = line
          ? line.translation
            ? line.text + ' · ' + line.translation
            : line.text
          : current.title
        if (!text || text === last) return
        last = text
        void syncLyricNotification(true, text).catch(() => undefined)
      }
      const onMode = useCaptionMode.subscribe(send)
      const onTrack = usePlayer.subscribe((current, previous) => {
        if (
          current.position !== previous.position ||
          current.current !== previous.current ||
          current.lyrics !== previous.lyrics
        )
          send()
      })
      send()
      return () => {
        onMode()
        onTrack()
        if (last) void syncLyricNotification(false, '').catch(() => undefined)
      }
    }
    if (!desktop) return
    const channel = captionChannel()
    let lastFrame: CaptionFrame | undefined
    // WebView timers can slow down when the player is minimised to the tray.
    let audio: HTMLAudioElement | undefined
    const onTime = () => {
      if (document.hidden) send()
    }
    const listen = (next?: HTMLAudioElement) => {
      if (audio === next) return
      audio?.removeEventListener('timeupdate', onTime)
      audio = next
      audio?.addEventListener('timeupdate', onTime)
    }
    const send = (force = false) => {
      const { mode } = useCaptionMode.getState()
      if (mode === 'off') {
        listen()
        lastFrame = undefined
        return
      }
      listen(output.browserElement)
      const { current, lyrics, position: clock, motion } = state()
      const position = document.hidden && audio ? audio.currentTime : clock
      const i = lyricIndex(lyrics, position * 1000)
      const line = lyrics[i]
      const frame: CaptionFrame = {
        key: keyOf(current) + ':' + i,
        title: current.title,
        subtitle: line?.translation || lyrics[i + 1]?.text || (!line ? current.artist : ''),
        position: position * 1000,
        line,
        locked: mode === 'locked',
        motion,
      }
      if (
        !force &&
        lastFrame &&
        frame.key === lastFrame.key &&
        frame.line === lastFrame.line &&
        frame.title === lastFrame.title &&
        frame.subtitle === lastFrame.subtitle &&
        frame.motion === lastFrame.motion &&
        frame.locked === lastFrame.locked &&
        (!line?.words.length || lastFrame.position === frame.position)
      )
        return
      lastFrame = frame
      channel.postMessage(frame)
    }
    const onMode = useCaptionMode.subscribe(() => send())
    const onTrack = usePlayer.subscribe((s, prev) => {
      if (
        s.position !== prev.position ||
        s.current !== prev.current ||
        s.lyrics !== prev.lyrics ||
        s.motion !== prev.motion
      )
        send()
    })
    channel.onmessage = ({ data }: MessageEvent<CaptionRequest>) => {
      if (data === 'ready') send(true)
      if (data === 'closed') useCaptionMode.setState({ mode: 'off' })
      if (data === 'hide') void changeMode('off')
      if (data === 'lock' && useCaptionMode.getState().mode === 'open') void changeMode('locked')
    }
    return () => {
      listen()
      onMode()
      onTrack()
      channel.close()
    }
  }, [])
}

export function CaptionButton({
  compact = false,
  labelled = false,
}: {
  compact?: boolean
  labelled?: boolean
}) {
  const { mode, busy } = useCaptionMode()
  const title = mobile
    ? ios
      ? mode === 'off'
        ? '打开锁屏歌词'
        : '关闭锁屏歌词'
      : mode === 'off'
        ? '打开通知栏歌词'
        : '关闭通知栏歌词'
    : mode === 'off'
      ? '打开桌面歌词'
      : mode === 'locked'
        ? '解锁桌面歌词'
        : '关闭桌面歌词'
  if (labelled)
    return (
      <button
        className="sheet-action"
        aria-pressed={mode !== 'off'}
        disabled={busy}
        onClick={() => void changeMode(mode === 'open' ? 'off' : 'open')}
      >
        <span className="caption-symbol">词</span>
        {title}
      </button>
    )
  return (
    <button
      type="button"
      className={'icon lyric-button' + (mode !== 'off' ? ' active caption-active' : '')}
      title={title}
      aria-label={title}
      aria-pressed={mode !== 'off'}
      disabled={busy}
      onClick={() => void changeMode(mode === 'open' ? 'off' : 'open')}
    >
      {mode === 'locked' ? <Lock /> : compact ? '词' : <span className="caption-symbol">词</span>}
    </button>
  )
}
