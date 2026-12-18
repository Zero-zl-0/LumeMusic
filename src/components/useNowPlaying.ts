import { useEffect, useRef, useState } from 'react'
import { ios, metadata, mobile, syncBackgroundPlayback } from '../adapters/platform'
import { log } from '../core/diagnostics'
import { keyOf } from '../core/source-engine/types'
import { output, state, syncMediaElement, usePlayer } from '../store'
import { useCover, useTrackCover } from './common'

// Only send a thumbnail across the bridge. The original URL can be a private
// blob owned by this WebView, or require the music platform's proxy headers.
function useArtwork(src?: string) {
  const [image, setImage] = useState<{ src: string; data: string }>()
  useEffect(() => {
    if (!src) return
    const cover = new Image()
    cover.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 384
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        const w = cover.naturalWidth
        const h = cover.naturalHeight
        const side = Math.min(w, h)
        ctx.drawImage(cover, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 384, 384)
        setImage({ src, data: canvas.toDataURL('image/jpeg', 0.84) })
      } catch (error) {
        log('warn', 'playback', '生成锁屏封面失败', {}, error)
      }
    }
    cover.onerror = () => {
      cover.onerror = null
      if (src !== '/mark.svg') cover.src = '/mark.svg'
    }
    cover.src = src
    return () => {
      cover.onload = null
      cover.onerror = null
    }
  }, [src])
  return image && image.src === src ? image.data : undefined
}

function report(error: unknown) {
  log('warn', 'playback', '后台播放状态同步失败', {}, error)
}

export function useNowPlaying() {
  const track = usePlayer((s) => s.current)
  const playing = usePlayer((s) => s.playing)
  const cover = usePlayer((s) => s.cover)
  const resolved = useTrackCover(ios && !cover ? track : undefined, ios && playing)
  const src = useCover(ios ? cover || resolved : undefined, ios && playing)
  const artwork = useArtwork(ios && output.element ? src || '/mark.svg' : undefined)
  const writes = useRef(Promise.resolve())
  const sent = useRef<{ trackId: string; artwork?: string }>(undefined)

  useEffect(() => {
    if (ios && artwork && state().current === track) metadata(track, artwork)
  }, [track, artwork])

  useEffect(() => {
    if (!mobile) return
    if (!ios) {
      void syncBackgroundPlayback(playing, track.title, track.artist).catch(report)
      return
    }
    const audio = output.element
    if (!audio) return
    const trackId = keyOf(track)
    let disposed = false
    const sync = (event?: Event) => {
      if (disposed || output.element !== audio || state().current !== track) return
      const { duration, currentTime, playbackRate } = audio
      if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) return
      // iOS can pause/resume the element itself during a phone call or a
      // route change. Do not cancel a pending track change on an ended event.
      const active = !audio.paused && !audio.ended
      if (!event || ['pause', 'playing', 'visibilitychange'].includes(event.type)) syncMediaElement(audio)
      // A pending resume must first pass the media clock check. A stale event
      // from the outgoing track must not pause the incoming media session.
      if ((active && !state().playing) || (!active && state().loading && !audio.ended)) return
      const running = active && !audio.seeking && audio.readyState >= audio.HAVE_FUTURE_DATA
      const rate = playbackRate > 0 ? playbackRate : 1
      if ('mediaSession' in navigator) {
        try {
          // Buffering and seeking are not pause commands.
          const playbackState = active ? 'playing' : 'paused'
          if (navigator.mediaSession.playbackState !== playbackState)
            navigator.mediaSession.playbackState = playbackState
          navigator.mediaSession.setPositionState?.({
            duration,
            playbackRate: rate,
            position: Math.min(duration, Math.max(0, currentTime)),
          })
        } catch (error) {
          log('warn', 'playback', '系统播放进度更新失败', {}, error)
        }
      }
      // Serialize native writes so a delayed thumbnail or a seek from the
      // previous track cannot win a race against the next track.
      writes.current = writes.current
        .then(async () => {
          if (disposed || output.element !== audio || state().current !== track) return
          if (active !== (!audio.paused && !audio.ended)) return
          const changed = sent.current?.trackId !== trackId || sent.current?.artwork !== artwork
          await syncBackgroundPlayback(running, track.title, track.artist, {
            trackId,
            album: track.album ?? '',
            duration,
            elapsed: audio.currentTime,
            rate,
            artwork: changed ? artwork?.split(',')[1] : undefined,
          })
          sent.current = { trackId, artwork }
        })
        .catch(report)
    }
    const events = ['playing', 'pause', 'waiting', 'seeked', 'durationchange', 'ratechange', 'ended']
    for (const name of events) audio.addEventListener(name, sync)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      disposed = true
      for (const name of events) audio.removeEventListener(name, sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [track, playing, artwork])
}
