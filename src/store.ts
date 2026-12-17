import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { tracks, renderTrack } from './core/studio'
import { createOfficial } from './adapters/official'
import { library, localBlob, media, http, metadata, native } from './adapters/platform'
import { AudioOutput } from './adapters/audio'
import { Sandbox } from './core/source-engine/sandbox'
import { resolveStreams } from './core/source-engine/fallback-resolver'
import {
  keyOf,
  names,
  remote,
  message,
  retry,
  type PluginRecord,
  type Track,
  type Quality,
  type Line,
  type Lyrics,
  type ISourcePlugin,
  type SongMeta,
  type Stream,
} from './core/source-engine/types'
import { decodeKrc, parseLyrics } from './core/lyrics'
import type { Playlist } from './core/playlist/importer'
import { advance, type PlayMode } from './core/playback'
import { removeQueueTracks, reorderQueueTracks } from './core/queue'
import { emptyShortcuts, type Shortcuts } from './core/shortcuts'
import { builtinSourceIds, builtinSources, defaultBuiltinDisabledIds } from './builtin-sources'
import type { UpdateSource } from './adapters/update'
export const official = createOfficial(http)
export const sandbox = new Sandbox(http)
export const output = new AudioOutput()
type Preferences = {
  light: boolean
  motion: boolean
  fallback: boolean
  record: boolean
  recordSearch: boolean
  searches: string[]
  lxOnly: boolean
  lxVipOnly: boolean
  closeToTray: boolean
  autoSync: boolean
  autoUpdate: boolean
  updateSource: UpdateSource
  crossfade: number
  volume: number
  quality: Quality
  disabled: string[]
  sourceDefaults: number
  shortcuts: Shortcuts
}
interface State extends Preferences {
  queue: Track[]
  current: Track
  playing: boolean
  loading: boolean
  position: number
  duration: number
  status: string
  via: string
  resolving?: { id: string; label: string }
  mode: PlayMode
  lyrics: Line[]
  cover?: string
  history: Track[]
  favorites: Track[]
  playlists: Playlist[]
  plugins: PluginRecord[]
  notice: string
  ready: boolean
}
const defaults: Preferences = {
  light: true,
  motion: true,
  fallback: true,
  record: true,
  recordSearch: true,
  searches: [],
  lxOnly: false,
  lxVipOnly: true,
  closeToTray: false,
  autoSync: true,
  autoUpdate: true,
  updateSource: 'github',
  crossfade: 1.5,
  volume: 0.68,
  disabled: [...defaultBuiltinDisabledIds],
  sourceDefaults: 1,
  shortcuts: { ...emptyShortcuts },
  quality: 'hires',
}
export const usePlayer = create<State>()(
  immer(() => ({
    ...defaults,
    queue: tracks,
    current: tracks[0],
    position: 0,
    duration: tracks[0].duration,
    playing: false,
    loading: false,
    mode: 'loop',
    status: '',
    via: '',
    lyrics: [],
    history: [],
    favorites: [],
    playlists: [],
    plugins: [],
    notice: '',
    ready: false,
  })),
)
export const state = usePlayer.getState
const update = usePlayer.setState
let toastTimer: ReturnType<typeof setTimeout>
export function notify(value: unknown) {
  clearTimeout(toastTimer)
  update({ notice: message(value).slice(0, 170) })
  toastTimer = setTimeout(() => update({ notice: '' }), 4000)
}
let writing = Promise.resolve()
export function prefer(patch: Partial<Preferences>) {
  update(patch)
  const prefs: Preferences = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof Preferences)[])
    Object.assign(prefs, { [key]: state()[key] })
  const { volume } = prefs
  output.setVolume(volume)
  writing = writing.then(() => library.put('settings', 'main', prefs)).catch(notify)
}
export async function init() {
  try {
    const [settings, history, favorites, playlists, plugins] = await Promise.all([
      library.read<Preferences>('settings'),
      library.read<Track>('history'),
      library.read<Track>('favorites'),
      library.read<Playlist>('playlists'),
      library.read<PluginRecord>('plugins'),
    ])
    const stored = settings[0]
    const migrating = stored?.sourceDefaults !== 1
    update({
      ...stored,
      disabled: migrating
        ? Array.from(new Set([...(stored?.disabled ?? []), ...defaultBuiltinDisabledIds]))
        : (stored?.disabled ?? [...defaultBuiltinDisabledIds]),
      sourceDefaults: 1,
      shortcuts: { ...emptyShortcuts, ...stored?.shortcuts },
      history,
      favorites,
      playlists,
      plugins: [...builtinSources, ...plugins.filter((plugin) => !builtinSourceIds.has(plugin.meta.id))],
    })
    output.setVolume(state().volume)
    if (migrating) prefer({})
  } catch (e) {
    notify('资料库打开失败 · ' + message(e))
  } finally {
    update({ ready: true })
  }
}
export function sources() {
  const { plugins, disabled } = state()
  return [...(native ? official.plugins : []), ...plugins.map((p) => sandbox.bind(p))].filter(
    (s) => !disabled.includes(s.meta.id),
  )
}
export function toggleSource(id: string) {
  const { disabled } = state()
  prefer({ disabled: disabled.includes(id) ? disabled.filter((x) => x !== id) : [...disabled, id] })
}
export async function install(record: PluginRecord) {
  if (state().plugins.some((plugin) => plugin.meta.id === record.meta.id && plugin.builtin))
    throw new Error('该音源为软件内置音源，不能覆盖')
  await library.put('plugins', record.meta.id, record)
  update((s) => {
    s.plugins = [record, ...s.plugins.filter((p) => p.meta.id !== record.meta.id)]
  })
}
export async function uninstall(id: string) {
  if (state().plugins.some((plugin) => plugin.meta.id === id && plugin.builtin))
    throw new Error('内置音源不能删除')
  await library.put('plugins', id, null)
  update((s) => {
    s.plugins = s.plugins.filter((p) => p.meta.id !== id)
  })
}
export async function savePlaylist(list: Playlist) {
  await library.put('playlists', list.id, list)
  update((s) => {
    s.playlists = [list, ...s.playlists.filter((p) => p.id !== list.id)]
  })
}
export function liked(t: Track, favorites: Track[]) {
  return favorites.some((f) => keyOf(f) === keyOf(t))
}
export function like(t: Track) {
  const remove = liked(t, state().favorites)
  update((s) => {
    if (remove) s.favorites = s.favorites.filter((f) => keyOf(f) !== keyOf(t))
    else s.favorites.unshift(t)
  })
  void library.put('favorites', keyOf(t), remove ? null : t).catch(notify)
}
export async function addFiles(files: File[]) {
  if (!files.length) return
  const local = state().playlists.find((p) => p.id === 'local')
  const all = new Map(local?.tracks.map((t) => [t.id, t]))
  for (const file of files) {
    if (!/\.(mp3|wav|flac|aac|ogg|m4a|opus|webm)$/i.test(file.name)) throw new Error('不支持的音频格式')
    const id = file.name + '-' + file.size + '-' + file.lastModified
    const parts = file.name.replace(/\.[^.]+$/, '').split(' - ')
    const title = parts.pop() ?? file.name
    const track: Track = {
      platform: 'local',
      id,
      title,
      artist: parts.join(' / ') || '本地音乐',
      album: '本地音乐',
      duration: 0,
    }
    await localBlob(id, file)
    all.set(id, track)
  }
  await savePlaylist({ id: 'local', title: '本地音乐', tracks: [...all.values()] })
  notify('已导入 ' + files.length + ' 个文件')
}
let revision = 0
export async function loadLyrics(file: File) {
  const id = keyOf(state().current)
  if (file.size > 2097152) throw new Error('歌词文件不能超过 2 MiB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const original =
    String.fromCharCode(...bytes.slice(0, 4)) === 'krc1'
      ? await decodeKrc(bytes)
      : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const data: Lyrics = {
    original,
    format: file.name.endsWith('.yrc') ? 'yrc' : file.name.endsWith('.krc') ? 'krc' : 'lrc',
  }
  const lines = parseLyrics(data)
  if (!lines.length) throw new Error('没有找到有效的歌词时间戳')
  await library.put('lyrics', id, data)
  if (keyOf(state().current) === id) {
    revision++
    update({ lyrics: lines })
  }
  notify('已关联本地歌词')
}
export function enqueue(t: Track) {
  update((s) => {
    if (!liked(t, s.queue)) s.queue.push(t)
  })
  notify('已在播放队列中')
}
export function removeFromQueue(keys: string[]) {
  const remove = new Set(keys)
  if (!remove.size) return
  const old = state().queue
  const next = removeQueueTracks(old, remove)
  if (next.length === old.length) return
  if (!next.length) stop()
  update({ queue: next })
  notify(next.length ? '已从播放队列移除 ' + (old.length - next.length) + ' 首' : '播放队列已清空')
}
export function clearQueue() {
  if (!state().queue.length) return
  stop()
  update({ queue: [] })
  notify('播放队列已清空')
}
const pendingOrders = new Set<string>()
export function reorderPlaylist(list: Playlist, from: number, to: number) {
  const id = list.id
  if (pendingOrders.has(id)) {
    notify('上一笔排序正在保存，请稍后再试')
    return
  }
  const tracks = reorderQueueTracks(list.tracks, from, to)
  if (tracks === list.tracks) return
  const index = state().playlists.findIndex((item) => item === list)
  if (index < 0) return
  const changed = { ...list, tracks }
  pendingOrders.add(id)
  update((s) => {
    s.playlists[index] = changed
  })
  void library
    .put('playlists', id, changed)
    .catch((error) => {
      const at = state().playlists.findIndex((item) => item === changed)
      if (at >= 0)
        update((s) => {
          s.playlists[at] = list
        })
      notify(error)
    })
    .finally(() => pendingOrders.delete(id))
}

export function reorderQueue(from: number, to: number) {
  const old = state().queue
  const next = reorderQueueTracks(old, from, to)
  if (next !== old) update({ queue: next })
}

let operation: AbortController | undefined
let autoStarted = false
let loaded = ''
let loadedPolicy = ''
function policy() {
  const { lxOnly, lxVipOnly, quality, disabled, plugins, fallback } = state()
  return JSON.stringify([lxOnly, lxVipOnly, quality, fallback, disabled, plugins.map((p) => p.hash)])
}
type PreparedAudio = {
  blob: Blob
  stream: Stream
  source: ISourcePlugin
  song: SongMeta
  lxFailure: string
}
type PreloadJob = { key: string; controller: AbortController; promise: Promise<PreparedAudio> }
let preloadTimer: ReturnType<typeof setTimeout> | undefined
let preloadJob: PreloadJob | undefined
const audioKey = (t: Track, activePolicy: string) => keyOf(t) + '|' + activePolicy
function clearPreloadTimer() {
  if (preloadTimer !== undefined) clearTimeout(preloadTimer)
  preloadTimer = undefined
}
function cancelPreload() {
  clearPreloadTimer()
  preloadJob?.controller.abort()
  preloadJob = undefined
}
async function prepareAudio(t: SongMeta, signal: AbortSignal): Promise<PreparedAudio> {
  const enabled = sources()
  const only = state().lxOnly || (enabled.length > 0 && enabled.every((s) => s.meta.protocol === 'lx'))
  const lx = enabled.filter((s) => s.meta.protocol === 'lx')
  if (only && !lx.length) throw new Error('已设置仅用 LX 播放，请先在音源管理中导入并启用洛雪音源')
  if (!enabled.length) throw new Error('没有启用可用的在线音源')
  const skipLX = state().lxVipOnly && !t.vip && !only
  let lxFailure = lx.length && !skipLX ? 'LX 不支持当前平台或音质' : ''
  for await (const result of resolveStreams(t, enabled, state().quality, signal, state().fallback, {
    lxOnly: only,
    lxVipOnly: state().lxVipOnly,
    indexes: native ? official.plugins : [],
    onLXFailure: (reason) => {
      lxFailure = reason
    },
  })) {
    signal.throwIfAborted()
    const { stream, source, song } = result
    try {
      const blob =
        source.meta.protocol === 'lx'
          ? await media(stream.url, false, 16000)
          : await retry(() => media(stream.url), 2, signal)
      signal.throwIfAborted()
      return { blob, stream, source, song, lxFailure }
    } catch {
      signal.throwIfAborted()
    }
  }
  throw new Error('预加载失败')
}
function schedulePrefetch() {
  clearPreloadTimer()
  const { queue, current, mode } = state()
  if (!queue.length || mode === 'shuffle') return
  const index = queue.findIndex((item) => keyOf(item) === keyOf(current))
  if (index < 0) return
  const nextIndex = advance(index, queue.length, mode, 1, false)
  if (nextIndex < 0 || nextIndex === index) return
  const next = queue[nextIndex]
  if (!remote(next) || next.vip) return
  const lxPath = state().lxOnly || !state().lxVipOnly
  if (lxPath && state().quality === 'hires') return
  const activePolicy = policy()
  const key = audioKey(next, activePolicy)
  if (preloadJob?.key === key) return
  preloadTimer = setTimeout(() => {
    preloadTimer = undefined
    if (keyOf(state().current) !== keyOf(current) || policy() !== activePolicy) return
    const now = state()
    if (now.mode === 'shuffle') return
    const at = now.queue.findIndex((item) => keyOf(item) === keyOf(current))
    if (at < 0) return
    const candidate = now.queue[advance(at, now.queue.length, now.mode, 1, false)]
    if (!candidate || keyOf(candidate) !== keyOf(next) || candidate.vip) return
    if (preloadJob?.key === key) return
    preloadJob?.controller.abort()
    const controller = new AbortController()
    const job: PreloadJob = { key, controller, promise: prepareAudio(next, controller.signal) }
    preloadJob = job
    job.promise.catch(() => {
      if (preloadJob === job) preloadJob = undefined
    })
  }, 1000)
}
export function stop() {
  operation?.abort()
  output.pause()
  cancelPreload()
  update({ playing: false, loading: false, resolving: undefined })
}
export function toggle() {
  if (state().loading || state().playing) {
    stop()
    return
  }
  if (output.element && loaded === keyOf(state().current) && !output.element.error) {
    if (remote(state().current) && loadedPolicy !== policy()) {
      void play(state().current, undefined, true)
      return
    }
    autoStarted = false
    void output
      .resume()
      .then(() => {
        update({ playing: true })
        schedulePrefetch()
      })
      .catch(notify)
  } else void play(state().current)
}
export function seek(value: number) {
  const target = Math.max(0, Math.min(value, state().duration))
  output.seek(target)
  autoStarted = false
  update({ position: target })
}
export function move(dir: number, auto = false) {
  const { queue, current, mode } = state()
  if (!queue.length) {
    if (auto) stop()
    return
  }
  const index = queue.findIndex((t) => keyOf(t) === keyOf(current))
  const next = advance(index, queue.length, mode, dir, auto)
  if (next < 0) return
  void play(queue[next], undefined, false, auto)
}
export function quality(level: Quality) {
  prefer({ quality: level })
  if (remote(state().current) && state().playing) void play(state().current, undefined, true)
}
export async function play(t: Track, queue?: Track[], keep = false, auto = false) {
  output.wake()
  operation?.abort()
  operation = new AbortController()
  const signal = operation.signal
  const activePolicy = policy()
  clearPreloadTimer()
  let readyJob: PreloadJob | undefined
  if (remote(t)) {
    const key = audioKey(t, activePolicy)
    if (preloadJob?.key === key) {
      readyJob = preloadJob
      preloadJob = undefined
    } else if (preloadJob) {
      preloadJob.controller.abort()
      preloadJob = undefined
    }
  } else if (preloadJob) {
    preloadJob.controller.abort()
    preloadJob = undefined
  }
  update({ loading: true, resolving: remote(t) ? { id: keyOf(t), label: '解析中' } : undefined })
  const prev = output.element
  const start = () =>
    keep ? (prev?.currentTime ?? 0) : !prev && keyOf(t) === keyOf(state().current) ? state().position : 0
  const fade = keep ? 0.12 : state().crossfade
  try {
    let el: HTMLAudioElement | undefined,
      status = '',
      via = '',
      notice = '',
      cover = t.cover
    const tried = new Set<string>()
    let lyrics: Promise<Line[]> | undefined
    if (!remote(t)) {
      const blob = t.platform === 'local' ? await localBlob(t.id) : await renderTrack(t)
      el = await output.load(blob, signal, start, fade, 0, true)
    } else {
      const enabled = sources(),
        only = state().lxOnly || (enabled.length > 0 && enabled.every((s) => s.meta.protocol === 'lx'))
      const lx = enabled.filter((s) => s.meta.protocol === 'lx')
      if (only && !lx.length) throw new Error('已设置仅用 LX 播放，请先在音源管理中导入并启用洛雪音源')
      if (!enabled.length) throw new Error('没有启用可用的在线音源')
      let failure = '未找到可用的公开音频，请检查音源或选择其他曲目'
      const skipLX = state().lxVipOnly && !t.vip && !only
      let lxFailure = lx.length && !skipLX ? 'LX 不支持当前平台或音质' : ''
      let preloaded: PreparedAudio | undefined
      if (readyJob) {
        const abortReady = () => readyJob?.controller.abort()
        signal.addEventListener('abort', abortReady, { once: true })
        try {
          preloaded = await readyJob.promise
        } catch {
          // A failed prefetch simply falls through to the normal resolver.
        } finally {
          signal.removeEventListener('abort', abortReady)
        }
        signal.throwIfAborted()
      }
      const results = (async function* () {
        if (preloaded) yield preloaded
        yield* resolveStreams(t, enabled, state().quality, signal, state().fallback, {
          lxOnly: only,
          lxVipOnly: state().lxVipOnly,
          indexes: native ? official.plugins : [],
          onAttempt: (s, candidate) => {
            if (!signal.aborted)
              update({
                resolving: {
                  id: keyOf(t),
                  label: (s.meta.protocol === 'lx' ? 'LX' : names[candidate.platform]) + ' 解析中',
                },
              })
          },
          onLXFailure: (reason) => {
            lxFailure = reason
          },
        })
      })()
      for await (const result of results) {
        signal.throwIfAborted()
        const { stream, source, song } = result
        if (tried.has(stream.url)) continue
        tried.add(stream.url)
        const isLX = source.meta.protocol === 'lx'
        const prepared = 'blob' in result ? (result as PreparedAudio) : undefined
        if (prepared?.lxFailure) lxFailure = prepared.lxFailure
        let decoding = false
        try {
          const blob =
            prepared
              ? prepared.blob
              : isLX
                ? await media(stream.url, false, 16000)
                : await retry(() => media(stream.url), 2, signal)
          signal.throwIfAborted()
          decoding = true
          el = await output.load(blob, signal, start, fade, t.duration, !!stream.preview)
          via = isLX ? 'LX' : source.meta.name
          if (lxFailure && !isLX) notice = lxFailure + '，已切换到' + source.meta.name
          if (isLX && song.platform !== t.platform)
            notice = 'LX 已匹配' + names[song.platform] + '的同一首歌'
          const format = stream.preview
            ? '试听'
            : stream.quality === 'hires'
              ? 'Hi-Res'
              : stream.quality.toUpperCase()
          status = isLX
            ? 'LX · ' + format + ' · ' + source.meta.name + ' · ' + names[song.platform]
            : source.meta.name + ' · ' + format
          const lyricSource =
            source.meta.protocol === 'lx'
              ? (official.plugins.find((s) => s.meta.id === song.platform) ?? source)
              : source
          lyrics = lyricSource
            .getLyric(song)
            .then(parseLyrics)
            .catch(() => [])
          cover = cover || song.cover
          if (!cover)
            void lyricSource
              .getPic(song)
              .then((pic) => {
                if (!signal.aborted && pic) update({ cover: pic })
              })
              .catch(() => undefined)
          break
        } catch (e) {
          failure = message(e)
          if (isLX)
            lxFailure = failure.includes('试听')
              ? 'LX 仅返回试听片段'
              : decoding
                ? 'LX 音频解码失败'
                : 'LX 音频下载失败'
          signal.throwIfAborted()
        }
      }
      if (!el) {
        const reason = only ? lxFailure + '，当前仅用 LX 播放' : failure
        throw new Error(
          t.vip && lx.some((s) => s.meta.supportedPlatforms.includes(t.platform))
            ? reason + '。可从 VIP 旁的外链打开官方歌曲页'
            : reason,
        )
      }
    }
    signal.throwIfAborted()
    autoStarted = false
    loaded = keyOf(t)
    loadedPolicy = activePolicy
    el.onended = () => {
      if (!state().loading) move(1, true)
    }
    el.onerror = () => {
      stop()
      notify('解码中断，请重新播放')
    }
    const current = { ...t, duration: t.duration || el.duration }
    update((s) => {
      s.current = current
      s.cover = cover
      s.duration = el.duration
      s.position = el.currentTime
      s.playing = true
      s.loading = false
      s.status = status
      s.via = via
      s.resolving = undefined
      if (!keep) s.lyrics = []
      if (queue) s.queue = queue
      if (s.record) s.history = [current, ...s.history.filter((x) => keyOf(x) !== loaded)].slice(0, 200)
    })
    if (notice) notify(notice)
    metadata(current)
    schedulePrefetch()
    if (state().record) void library.put('history', loaded, current).catch(notify)
    const generation = ++revision
    void library
      .get<Lyrics>('lyrics', loaded)
      .then(async (saved) => {
        const lines = saved ? parseLyrics(saved) : await lyrics
        if (generation === revision && lines) update({ lyrics: lines })
      })
      .catch(notify)
  } catch (error) {
    if (signal.aborted) return
    update({ loading: false, resolving: undefined, playing: !!prev && !prev.paused })
    if (auto && prev?.ended) update({ playing: false })
    notify(error)
  }
}
export function tick() {
  const el = output.element
  if (!el || !state().playing) return
  update({ position: el.currentTime })
  const { crossfade, loading } = state()
  if (
    !autoStarted &&
    !loading &&
    crossfade > 0 &&
    el.duration > crossfade * 2 &&
    el.duration - el.currentTime <= crossfade
  ) {
    autoStarted = true
    move(1, true)
  }
}
