import { keyOf, type Track } from './source-engine/types'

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
