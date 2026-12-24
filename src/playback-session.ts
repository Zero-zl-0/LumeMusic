import { playbackStorage } from './adapters/cloud'
import type { Session } from './core/cloud-protocol'
import { log } from './core/diagnostics'
import { readPlayback } from './core/playback'
import { keyOf, type Track } from './core/source-engine/types'
import { tracks } from './core/studio'
import { profileId, state, usePlayer } from './store'

let disconnect: (() => void) | undefined
let pending = Promise.resolve()

// Called once the local/cloud profile has been selected. Never start audio
// here or replace a track already attached to Android's running service.
export async function watchPlayback(session?: Session) {
  disconnect?.()
  const owner = profileId()
  const cache = playbackStorage(session)
  const initial = state()
  let savedQueue: Track[] | undefined
  if (!initial.loading && !initial.playing && initial.current === tracks[0]) {
    try {
      await pending
      const saved = await cache.load()
      const now = state()
      if (owner !== profileId()) return
      if (
        !now.loading &&
        !now.playing &&
        now.current === initial.current &&
        now.queue === initial.queue
      ) {
        const local = now.playlists.find((p) => p.id === 'local')
        const restored = readPlayback(saved, local?.tracks ?? [])
        if (restored) {
          usePlayer.setState(restored)
          savedQueue = state().queue
        }
      }
    } catch (error) {
      log('warn', 'playback', '读取上次播放位置失败', {}, error)
    }
  }
  if (owner !== profileId()) return

  let lastPosition = state().position
  const save = (s: ReturnType<typeof state>) => {
    lastPosition = s.position
    if (s.current === tracks[0] && s.queue.length) return
    const { current, queue, position, duration, mode, cover } = s
    const id = keyOf(current)
    pending = pending
      .then(async () => {
        // A removed track may still be playing. Do not put it back on restart.
        if (!queue.length || (queue !== savedQueue && !queue.some((t) => keyOf(t) === id))) {
          await cache.clear()
          savedQueue = undefined
          return
        }
        await cache.save(
          { id, position, duration, mode, cover },
          queue === savedQueue ? undefined : queue,
        )
        savedQueue = queue
      })
      .catch((error) => log('warn', 'playback', '保存播放进度失败', {}, error))
  }
  const unsubscribe = usePlayer.subscribe((s, prev) => {
    if (owner !== profileId()) return
    if (
      s.current !== prev.current ||
      s.queue !== prev.queue ||
      s.mode !== prev.mode ||
      s.playing !== prev.playing ||
      s.cover !== prev.cover ||
      Math.abs(s.position - lastPosition) >= 5 ||
      (!s.playing && s.position !== prev.position)
    )
      save(s)
  })
  const flush = () => {
    if (owner === profileId() && state().current !== tracks[0]) save(state())
  }
  const onVisibility = () => {
    if (document.hidden) flush()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', flush)
  disconnect = () => {
    unsubscribe()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', flush)
  }
  if (!savedQueue) flush()
}
