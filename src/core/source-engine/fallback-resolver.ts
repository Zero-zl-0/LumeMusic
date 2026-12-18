import { qualities, timed, type ISourcePlugin, type Quality, type SongMeta, type Stream } from './types'
import { searchProviders, type SearchProvider } from '../search'
import { lxQuality } from './lx'
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\s]/gu, '')
function similarity(a: string, b: string) {
  a = norm(a)
  b = norm(b)
  if (!a || !b) return 0
  if (a === b) return 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++)
      row.push(Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1])))
    prev = row
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length)
}
const artists = (s: string) => s.split(/\s*(?:[、&/，,]|feat\.?|\sx\s)\s*/i).filter(Boolean)
export function scoreMatch(a: SongMeta, b: SongMeta) {
  const diff = Math.abs(a.duration - b.duration)
  if (diff > 3 || !a.duration || !b.duration || [a.artist, b.artist].includes('未知歌手')) return 0
  const mix = (s: string) =>
    s
      .toLowerCase()
      .match(/\b(?:live|remix|instrumental|cover|acoustic)\b|现场|伴奏|翻唱/g)
      ?.join() ?? ''
  if (mix(a.title) !== mix(b.title)) return 0
  const title = similarity(a.title, b.title)
  const singer = Math.max(
    0,
    ...artists(a.artist).flatMap((x) => artists(b.artist).map((y) => similarity(x, y))),
  )
  if (title < 0.78 || singer < 0.72) return 0
  return title * 0.52 + singer * 0.33 + 0.15 * (1 - diff / 4)
}
export type Resolution = { song: SongMeta; source: ISourcePlugin; stream: Stream }
export type ResolutionOptions = {
  lxOnly?: boolean
  lxVipOnly?: boolean
  firstBatchTimeoutMs?: number
  indexes?: SearchProvider[]
  onAttempt?: (source: ISourcePlugin, candidate: SongMeta) => void
  onFailure?: (source: ISourcePlugin, candidate: SongMeta, quality: Quality, error: unknown) => void
  onLXFailure?: (reason: string) => void
}
export async function* resolveStreams(
  song: SongMeta,
  sources: ISourcePlugin[],
  preferred: Quality = '320k',
  signal?: AbortSignal,
  fallback = true,
  options: ResolutionOptions = {},
): AsyncGenerator<Resolution> {
  const regular = sources.filter((s) => s.meta.protocol !== 'lx')
  const home = regular.find((s) => s.meta.id === (song.sourceId ?? song.platform))
  const platform = regular.find((s) => s.meta.id === song.platform)
  const lx = sources.filter((s) => s.meta.protocol === 'lx')
  // When enabled, ordinary tracks go straight to the platform's public stream.
  // Explicitly choosing "LX only" still takes precedence over VIP-only mode.
  const vipOnly = options.lxVipOnly === true
  const skipLX = vipOnly && song.vip === false && !options.lxOnly
  // Playlists saved by older versions may omit the VIP flag. Those tracks still
  // get the fast public stream first, then fall back to LX (which can serve VIP
  // songs) when the platform returns no playable address.
  const lxLast = vipOnly && song.vip === undefined && !options.lxOnly
  // A slow, broken media URL should not consume the entire resolution deadline.
  // Credit at most one download timeout across all candidates, never one per URL.
  let lxDeadline: number | undefined
  let mediaCredit = 16000
  const levels = qualities.slice(qualities.indexOf(preferred))
  let preview: Resolution | undefined
  const attempt = async (
    source: ISourcePlugin,
    candidate: SongMeta,
    q: Quality,
    remaining: number,
    group?: AbortSignal,
    cap = 7000,
  ) => {
    signal?.throwIfAborted()
    const isLX = source.meta.protocol === 'lx'
    if (isLX) lxDeadline ??= Date.now() + 12000
    // Keep lower qualities reachable even when a VIP track has no high-res stream.
    const choices = isLX && (options.lxOnly || candidate.vip) ? remaining : 1
    const timeout = isLX ? Math.min(cap, Math.floor(((lxDeadline ?? 0) - Date.now()) / choices)) : 15500
    if (timeout <= 0) return
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    group?.addEventListener('abort', cancel, { once: true })
    try {
      options.onAttempt?.(source, candidate)
      const stream = await timed(() => source.getMusicUrl(candidate, q, controller.signal), timeout)
      signal?.throwIfAborted()
      if (group?.aborted) return
      const item = { song: candidate, source, stream }
      if (
        stream.preview ||
        (!isLX && candidate.preview) ||
        (stream.duration && song.duration && stream.duration < song.duration - 3)
      ) {
        options.onFailure?.(source, candidate, q, '仅返回试听片段')
        if (isLX) options.onLXFailure?.('LX 仅返回试听片段')
        preview ??= { ...item, stream: { ...stream, preview: true } }
      } else return item
    } catch (error) {
      signal?.throwIfAborted()
      if (group?.aborted) return
      options.onFailure?.(source, candidate, q, error)
      if (isLX)
        options.onLXFailure?.(
          error instanceof Error && error.message.includes('超时') ? 'LX 解析超时' : 'LX 未返回可用地址',
        )
      return
    } finally {
      group?.removeEventListener('abort', cancel)
      signal?.removeEventListener('abort', cancel)
      controller.abort()
    }
  }
  async function* tryGroup(candidates: { t: SongMeta; source: ISourcePlugin }[]) {
    // A catalog can omit formats. Probe those last rather than excluding them.
    const attempts = candidates.flatMap(({ t, source }) => {
      const isLX = source.meta.protocol === 'lx'
      const supported = levels.filter(
        (q) =>
          source.meta.qualities.includes(q) &&
          (!isLX || source.meta.abilities?.[t.platform]?.includes(q)),
      )
      const known = isLX
        ? supported.filter(
            (q) => q === preferred || t.details?.sizes?.[q] || t.details?.hashes?.[lxQuality(q)],
          )
        : []
      const order = known.length ? [...known, ...supported.filter((q) => !known.includes(q))] : supported
      return order.map((q, index) => ({
        source,
        t,
        q,
        remaining: order.length - index,
        priority: levels.indexOf(q) + (known.length && !known.includes(q) ? levels.length : 0),
      }))
    })
    attempts.sort((a, b) => a.priority - b.priority)
    type Candidate = (typeof attempts)[number]
    // Give the first source a head start. Slow workers may finish while the
    // player validates another URL. Keep those results until it accepts one.
    async function* sameQuality(batch: Candidate[]) {
      if (batch.length === 1 || batch[0].source.meta.protocol !== 'lx') {
        for (const { source, t, q, remaining } of batch) {
          const item = await attempt(source, t, q, remaining)
          if (item) yield item
        }
        return
      }
      const group = new AbortController()
      const pending = new Map<number, Promise<{ index: number; item?: Resolution }>>()
      const cap = Math.max(1500, Math.min(3500, Math.floor(6000 / Math.ceil(batch.length / 3))))
      // A larger source list otherwise cuts the first wave down to 1.5–2s.
      // attempt() still reserves time for lower qualities within lxDeadline.
      const firstCap = Math.max(cap, Math.min(3500, options.firstBatchTimeoutMs ?? cap))
      let cursor = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        while (cursor < batch.length || pending.size) {
          signal?.throwIfAborted()
          if (cursor < batch.length && pending.size < 3) {
            const index = cursor++
            const { source, t, q, remaining } = batch[index]
            pending.set(
              index,
              attempt(source, t, q, remaining, group.signal, index < 3 ? firstCap : cap).then(
                (item) => ({ index, item }),
                () => ({ index }),
              ),
            )
          }
          const stagger = cursor < batch.length && pending.size < 3
          const result = stagger
            ? await Promise.race([
                ...pending.values(),
                new Promise<undefined>((resolve) => {
                  timer = setTimeout(() => resolve(undefined), 160)
                }),
              ])
            : await Promise.race(pending.values())
          clearTimeout(timer)
          signal?.throwIfAborted()
          if (!result) continue
          pending.delete(result.index)
          if (result.item) yield result.item
        }
      } finally {
        clearTimeout(timer)
        group.abort()
      }
    }
    for (let start = 0; start < attempts.length;) {
      let end = start + 1
      while (end < attempts.length && attempts[end].priority === attempts[start].priority) end++
      for await (const result of sameQuality(attempts.slice(start, end))) {
        const handedOff = Date.now()
        yield result
        if (result.source.meta.protocol === 'lx' && lxDeadline !== undefined) {
          const elapsed = Math.min(mediaCredit, Math.max(0, Date.now() - handedOff))
          mediaCredit -= elapsed
          lxDeadline += elapsed
        }
      }
      start = end
    }
  }
  const lxFor = (t: SongMeta) =>
    lx.filter((s) => s.meta.supportedPlatforms.includes(t.platform)).map((source) => ({ source, t }))
  // Source priority is stronger than bitrate. Do not request the official stream until LX is exhausted.
  if (!skipLX && !lxLast) yield* tryGroup(lxFor(song))
  const primary = [...new Set([home, platform])].flatMap((source) =>
    source ? [{ source, t: song }] : [],
  )
  const cache = new Map<string, Promise<SongMeta[]>>()
  const findCandidates = async <T extends SearchProvider>(providers: T[], onlyLX: boolean) => {
    const searches = providers.flatMap((source) =>
      source.meta.supportedPlatforms
        .filter(
          (p) =>
            (p !== song.platform ||
              (source.meta.id !== song.platform && source.meta.id !== song.sourceId)) &&
            (!onlyLX || lx.some((s) => s.meta.supportedPlatforms.includes(p))),
        )
        .map(async (p) => {
          try {
            const key = source.meta.id + ':' + p
            const job = cache.get(key) ?? source.search(song.title + ' ' + song.artist, p, 1, 12)
            cache.set(key, job)
            const list = await timed(() => job, onlyLX ? 4000 : 8500)
            return list
              .filter((t) => t.platform === p)
              .map((t) => ({ source, t, score: scoreMatch(song, t) }))
              .filter((r) => r.score >= 0.82)
              .sort((a, b) => b.score - a.score)
              .slice(0, 1)
          } catch {
            return []
          }
        }),
    )
    const matches = (await Promise.all(searches)).flat()
    signal?.throwIfAborted()
    return matches.sort((a, b) => b.score - a.score)
  }
  // Resolve matched platform IDs using the corresponding LX handler before handing off to official streams.
  async function* matchedLX() {
    if (
      skipLX ||
      !fallback ||
      !lx.some((s) => s.meta.supportedPlatforms.some((p) => p !== song.platform)) ||
      (lxDeadline && Date.now() >= lxDeadline)
    )
      return
    const matched = await findCandidates(
      searchProviders(sources, options.indexes ?? []).filter((s) => s.meta.protocol !== 'lx'),
      true,
    )
    if (matched.length) yield* tryGroup(matched.flatMap(({ t }) => lxFor(t)))
  }
  if (!skipLX && !lxLast) yield* matchedLX()
  signal?.throwIfAborted()
  if (!options.lxOnly) {
    yield* tryGroup(primary)
    if (lxLast) {
      yield* tryGroup(lxFor(song))
      yield* matchedLX()
    }
    if (fallback) {
      const extra = await findCandidates(regular, false)
      yield* tryGroup(extra)
    }
  }
  signal?.throwIfAborted()
  if (preview) yield preview
}
