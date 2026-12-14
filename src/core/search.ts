import { keyOf, type ISourcePlugin, type Platform, type Track } from './source-engine/types'

const normalized = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
export function rememberSearch(items: readonly string[], input: string): string[] {
  const term = input.trim().slice(0, 100)
  if (!term) return [...items]
  const key = normalized(term)
  return [term, ...items.filter((s) => normalized(s) !== key)].slice(0, 20)
}
export function matchingHistory(items: readonly string[], input: string) {
  const key = normalized(input)
  return items.filter((term) => normalized(term).includes(key))
}
export function orderResults(items: Track[], keyword: string) {
  const phrase = normalized(keyword)
  const score = (t: Track) => {
    const title = normalized(t.title)
    if (title === phrase) return 0
    if (title.startsWith(phrase)) return 1
    if (normalized(t.artist) === phrase) return 2
    return 3
  }
  const seen = new Map<string, Track>()
  for (const track of items) if (!seen.has(keyOf(track))) seen.set(keyOf(track), track)
  return [...seen.values()].sort((a, b) => score(a) - score(b))
}
export function localMatches(items: Track[], keyword: string) {
  const terms = normalized(keyword).split(' ')
  return orderResults(
    items.filter((t) => {
      const text = normalized([t.title, t.artist, t.album].join(' '))
      return terms.every((term) => text.includes(term))
    }),
    keyword,
  )
}
export const PAGE_SIZE = 20
export type SearchProvider = Pick<ISourcePlugin, 'meta' | 'search'>

// LX scripts declare platforms and resolve track IDs. Supply missing platform
// indexes without adding their playback methods to the enabled sources.
export function searchProviders(active: ISourcePlugin[], builtins: SearchProvider[]): SearchProvider[] {
  const covered = new Set(
    active.flatMap(({ meta }) =>
      meta.protocol === 'lx' ? meta.supportedPlatforms.filter((p) => meta.abilities?.[p]?.length) : [],
    ),
  )
  const ids = new Set(active.map((s) => s.meta.id))
  const indexes = builtins
    .filter(({ meta }) => !ids.has(meta.id) && meta.supportedPlatforms.some((p) => covered.has(p)))
    .map(({ meta, search }) => ({ meta, search }))
  return [...active, ...indexes]
}
export function catalogs(sources: SearchProvider[], p: Platform) {
  return sources.filter((s) => s.meta.protocol !== 'lx' && s.meta.supportedPlatforms.includes(p))
}
export async function searchPlatform(
  sources: SearchProvider[],
  p: Platform,
  word: string,
  page: number,
) {
  const calls = catalogs(sources, p).map(async (s) => s.search(word, p, page, PAGE_SIZE))
  const responses = await Promise.allSettled(calls)
  const failed = responses.filter((x) => x.status === 'rejected').length
  if (failed && failed === responses.length) throw new Error('当前平台搜索失败，请重试')
  const items = responses.flatMap((r) =>
    r.status === 'fulfilled' ? r.value.filter((t) => t.platform === p) : [],
  )
  return {
    items: orderResults(items, word),
    failed,
    more: responses.some((r) => r.status === 'fulfilled' && r.value.length >= PAGE_SIZE),
  }
}
