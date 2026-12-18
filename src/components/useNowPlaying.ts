import { useEffect, useState } from 'react'
import { ios, mobile, syncBackgroundPlayback } from '../adapters/platform'
import { log } from '../core/diagnostics'
import { IOSPlayback } from '../adapters/ios-audio'
import { output, state, usePlayer } from '../store'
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

  useEffect(() => {
    if (!mobile) return
    if (!ios) {
      void syncBackgroundPlayback(playing, track.title, track.artist).catch(report)
      return
    }
    // The native player owns the clock and controls. Only append cover art to
    // its current item; a late image must never revert a background handoff.
    const active = output.element
    if (!(active instanceof IOSPlayback) || !artwork || state().current !== track) return
    void syncBackgroundPlayback(!active.paused, track.title, track.artist, {
      trackId: active.id,
      album: track.album ?? '',
      duration: active.duration,
      elapsed: active.currentTime,
      rate: 1,
      artwork: artwork.split(',')[1],
    }).catch(report)
  }, [track, playing, artwork])
}
