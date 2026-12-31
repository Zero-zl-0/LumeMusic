import { keyOf, type Track } from './source-engine/types'

// Put `track` right after the current song, moving it if it is already queued.
// Without a current slot, the front of the queue is the next slot to play.
export function playNextQueueTracks(items: Track[], track: Track, current: Track) {
  const key = keyOf(track)
  const currentKey = keyOf(current)
  if (key === currentKey) return items
  const rest = items.filter((item) => keyOf(item) !== key)
  const currentIndex = rest.findIndex((item) => keyOf(item) === currentKey)
  const next = rest.slice()
  next.splice(currentIndex < 0 ? 0 : currentIndex + 1, 0, track)
  return next.length === items.length && next.every((item, index) => keyOf(item) === keyOf(items[index]))
    ? items
    : next
}

export function removeQueueTracks(items: Track[], keys: Iterable<string>) {
  const remove = new Set(keys)
  return items.filter((item) => !remove.has(keyOf(item)))
}

export function reorderQueueTracks(items: Track[], from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items
  const next = items.slice()
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}
