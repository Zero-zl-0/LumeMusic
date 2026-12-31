import { log, type LogFields } from './core/diagnostics'
import type { Collection } from './core/cloud-library'
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { tracks, renderTrack } from './core/studio'
import { createOfficial } from './adapters/official'
import { mobile, library, localBlob, media, http, metadata, native } from './adapters/platform'
import { openAudio, releaseInput, type AudioInput } from './adapters/streaming'
import { AudioOutput } from './adapters/audio'
import {
  MobilePlayback,
  prepareMobile,
  beginPlayback,
  cancelPlaybackStart,
  runningPlayback,
  rememberQueue,
} from './adapters/mobile-audio'
import { Sandbox } from './core/source-engine/sandbox'
import { resolveStreams } from './core/source-engine/fallback-resolver'
import {
  keyOf,
  names,
  remote,
  message,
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
import { playNextQueueTracks, removeQueueTracks, reorderQueueTracks } from './core/queue'
import { emptyShortcuts, type Shortcuts } from './core/shortcuts'
import { builtinSourceIds, builtinSources, upgradeDisabled } from './builtin-sources'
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
  playlistOrder: string[]
  hiddenSyncedLists: string[]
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
  actualQuality?: Quality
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
  playlistOrder: [],
  hiddenSyncedLists: [],
  autoUpdate: true,
  updateSource: 'github',
  crossfade: 1.5,
  volume: 0.68,
  disabled: [],
  sourceDefaults: 2,
  shortcuts: { ...emptyShortcuts },
  quality: '320k',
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
// Keep the existing SQLite library as the signed-out profile. While signed in,
// account changes are persisted by the encrypted cache in cloud.ts.
let guest: Collection | undefined
let profileVersion = 0
export const profileId = () => profileVersion
export function collection(): Collection {
  const { playlists, history, favorites, searches, hiddenSyncedLists } = state()
  return {
    playlists: playlists.filter((p) => p.id !== 'local'),
    history,
    favorites,
    searches,
    hiddenSyncedLists,
  }
}
export function switchCollection(next?: (current: Collection) => Collection, resetPlayback = false) {
  return writePlaylist(async () => {
    if (!guest && !next) return
    const data = next ? next(collection()) : guest!
    if (!guest || !next) profileVersion++
    if (!guest) guest = collection()
    if (!next) guest = undefined
    const local = state().playlists.filter((p) => p.id === 'local')
    if (resetPlayback) {
      stop()
      revision++
      loaded = ''
      update({
        queue: [],
        current: tracks[0],
        mode: 'loop',
        lyrics: [],
        via: '',
        position: 0,
        duration: tracks[0].duration,
        cover: undefined,
        status: '',
        actualQuality: undefined,
      })
    }
    update({
      ...data,
      playlists: [...data.playlists, ...local],
      playlistOrder: data.playlists.map((p) => p.id),
    })
  })
}
function libraryFailure(error: unknown) {
  log('error', 'library', '本地数据读写失败', {}, error)
  notify(error)
}
export function prefer(patch: Partial<Preferences>) {
  update(patch)
  const prefs: Preferences = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof Preferences)[])
    Object.assign(prefs, { [key]: state()[key] })
  if (guest) {
    prefs.searches = guest.searches
    prefs.playlistOrder = guest.playlists.map((p) => p.id)
    prefs.hiddenSyncedLists = guest.hiddenSyncedLists
  }
  if (patch.volume !== undefined) output.setVolume(prefs.volume)
  writing = writing.then(() => library.put('settings', 'main', prefs)).catch(libraryFailure)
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
    // Older libraries only had a modification timestamp. Keep that order until
    // the first edit and put previously unseen imports before the saved rows.
    const rank = new Map((stored?.playlistOrder ?? []).map((id, i) => [id, i]))
    playlists.sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1))
    const migrating = (stored?.sourceDefaults ?? 0) < defaults.sourceDefaults
    const disabled = stored?.disabled ?? []
    update({
      ...stored,
      disabled: migrating ? upgradeDisabled(disabled) : disabled,
      quality:
        migrating && stored?.quality === 'hires'
          ? defaults.quality
          : (stored?.quality ?? defaults.quality),
      sourceDefaults: defaults.sourceDefaults,
      shortcuts: { ...emptyShortcuts, ...stored?.shortcuts },
      history,
      favorites,
      playlists,
      plugins: [...builtinSources, ...plugins.filter((plugin) => !builtinSourceIds.has(plugin.meta.id))],
    })
    output.setVolume(state().volume)
    if (migrating || !stored?.playlistOrder) prefer({ playlistOrder: playlistIds() })
    if (!operation) {
      const live = await runningPlayback()
      if (live && !operation) {
        if (live.mode) update({ mode: live.mode })
        void play(live.item, live.queue, false, false, false, live.input)
      }
    }
    log('info', 'library', '资料库已就绪')
    log('info', 'source', '已启用音源', { count: sources().length, requested: state().quality })
  } catch (e) {
    log('error', 'library', '资料库初始化失败', {}, e)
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
export function sourceLabel(id: string): LogFields['source'] {
  const index = builtinSources.findIndex((item) => item.meta.id === id)
  if (index >= 0) return `内置 LX #${index + 1}`
  if (official.plugins.some((item) => item.meta.id === id)) return '官方'
  return state().plugins.find((item) => item.meta.id === id)?.meta.protocol === 'lx' ? 'LX' : '自定义'
}
export function toggleSource(id: string) {
  const { disabled } = state()
  log('info', 'source', disabled.includes(id) ? '启用音源' : '停用音源', {
    source: sourceLabel(id),
    platform: official.plugins.find((p) => p.meta.id === id)?.meta.supportedPlatforms[0],
  })
  prefer({ disabled: disabled.includes(id) ? disabled.filter((x) => x !== id) : [...disabled, id] })
}
export async function install(record: PluginRecord) {
  if (state().plugins.some((plugin) => plugin.meta.id === record.meta.id && plugin.builtin))
    throw new Error('该音源为软件内置音源，不能覆盖')
  await library.put('plugins', record.meta.id, record)
  log('info', 'source', '安装或更新音源', { source: record.meta.protocol === 'lx' ? 'LX' : '自定义' })
  update((s) => {
    s.plugins = [record, ...s.plugins.filter((p) => p.meta.id !== record.meta.id)]
  })
}
export async function uninstall(id: string) {
  if (state().plugins.some((plugin) => plugin.meta.id === id && plugin.builtin))
    throw new Error('内置音源不能删除')
  await library.put('plugins', id, null)
  log('info', 'source', '移除音源', { source: sourceLabel(id) })
  update((s) => {
    s.plugins = s.plugins.filter((p) => p.meta.id !== id)
  })
}
function playlistIds() {
  return state()
    .playlists.filter((p) => p.id !== 'local')
    .map((p) => p.id)
}

// A pending song edit or automatic sync must never write back over a deletion.
let playlistWrites = Promise.resolve()
function writePlaylist(task: () => Promise<void>) {
  const result = playlistWrites.then(task)
  playlistWrites = result.catch(() => {})
  return result
}

export function savePlaylist(list: Playlist, automatic = false, owner = profileId()) {
  return writePlaylist(async () => {
    if (owner !== profileId() && list.id !== 'local') throw new Error('资料库已切换，请重新导入')
    if (automatic && state().hiddenSyncedLists.includes(list.id)) return
    if (!guest || list.id === 'local') await library.put('playlists', list.id, list)
    const index = state().playlists.findIndex((p) => p.id === list.id)
    update((s) => {
      if (index < 0) s.playlists.unshift(list)
      else s.playlists[index] = list
    })
    if (index < 0 && list.id !== 'local') {
      prefer({
        playlistOrder: playlistIds(),
        hiddenSyncedLists: state().hiddenSyncedLists.filter((id) => id !== list.id),
      })
    }
  })
}

export function movePlaylist(from: number, to: number) {
  const items = state().playlists.filter((p) => p.id !== 'local')
  if (from === to || !items[from] || !items[to]) return
  items.splice(to, 0, ...items.splice(from, 1))
  const local = state().playlists.filter((p) => p.id === 'local')
  update({ playlists: items.concat(local) })
  prefer({ playlistOrder: playlistIds() })
}

export function deletePlaylist(id: string) {
  const owner = profileId()
  return writePlaylist(async () => {
    if (owner !== profileId()) throw new Error('资料库已切换')
    if (id === 'local' || !state().playlists.some((p) => p.id === id))
      throw new Error('该歌单无法删除或已被移除')
    if (!guest) await library.put('playlists', id, null)
    update({ playlists: state().playlists.filter((p) => p.id !== id) })
    const hidden = state().hiddenSyncedLists
    prefer({
      playlistOrder: playlistIds(),
      hiddenSyncedLists: id.startsWith('sync:') ? [...hidden, id] : hidden,
    })
    log('info', 'library', '删除本机歌单')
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
  if (!guest) void library.put('favorites', keyOf(t), remove ? null : t).catch(libraryFailure)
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
  log('info', 'library', '导入本地音乐', { count: files.length })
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
  log('info', 'library', '关联本地歌词')
  notify('已关联本地歌词')
}
export function enqueue(t: Track) {
  update((s) => {
    if (!liked(t, s.queue)) s.queue.push(t)
  })
  notify('已在播放队列中')
}
export function playNext(t: Track) {
  const { queue, current } = state()
  if (keyOf(t) === keyOf(current)) {
    notify('当前歌曲正在播放')
    return
  }
  const next = playNextQueueTracks(queue, t, current)
  if (next !== queue) update({ queue: next })
  notify(next === queue ? '已在下一首播放' : '已设为下一首播放')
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
  void writePlaylist(async () => {
    if ((!guest || id === 'local') && state().playlists.includes(changed))
      await library.put('playlists', id, changed)
  })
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
let resuming: AbortController | undefined
function cancelResume() {
  resuming?.abort()
  resuming = undefined
}
let autoStarted = false
let loaded = ''
let loadedPolicy = ''
function policy() {
  const { lxOnly, lxVipOnly, quality, disabled, plugins, fallback } = state()
  return JSON.stringify([lxOnly, lxVipOnly, quality, fallback, disabled, plugins.map((p) => p.hash)])
}
type PreparedAudio = {
  input: AudioInput
  stream: Stream
  source: ISourcePlugin
  song: SongMeta
  lxFailure: string
}
type Preloaded = PreparedAudio | { input: AudioInput }
type PreloadJob = { key: string; controller: AbortController; promise: Promise<Preloaded> }
let preloadTimer: ReturnType<typeof setTimeout> | undefined
let preloadJob: PreloadJob | undefined
const audioKey = (t: Track, activePolicy: string) => keyOf(t) + '|' + activePolicy
function clearPreloadTimer() {
  if (preloadTimer !== undefined) clearTimeout(preloadTimer)
  preloadTimer = undefined
}
function cancelPreload() {
  clearPreloadTimer()
  const stale = preloadJob
  preloadJob = undefined
  if (stale) {
    stale.controller.abort()
    void stale.promise.then(
      ({ input }) => releaseInput(input),
      () => undefined,
    )
  }
}
async function prepareAudio(t: Track, signal: AbortSignal): Promise<Preloaded> {
  const parent = output.element
  const spec = {
    track: t,
    after: parent instanceof MobilePlayback ? parent.id : undefined,
    fade: state().crossfade,
  }
  if (!remote(t)) {
    const blob = t.platform === 'local' ? await localBlob(t.id) : await renderTrack(t)
    return { input: await prepareMobile(blob, signal, { ...spec, preview: true }) }
  }
  const enabled = sources()
  const only = state().lxOnly || (enabled.length > 0 && enabled.every((s) => s.meta.protocol === 'lx'))
  const lx = enabled.filter((s) => s.meta.protocol === 'lx')
  if (only && !lx.length) throw new Error('已设置仅用 LX 播放，请先在音源管理中导入并启用洛雪音源')
  if (!enabled.length) throw new Error('没有启用可用的在线音源')
  const skipLX = state().lxVipOnly && t.vip === false && !only
  const lxLast = state().lxVipOnly && t.vip === undefined && !only
  let lxFailure = lx.length && !skipLX && !lxLast ? 'LX 不支持当前平台或音质' : ''
  for await (const result of resolveStreams(t, enabled, state().quality, signal, state().fallback, {
    lxOnly: only,
    lxVipOnly: state().lxVipOnly,
    firstBatchTimeoutMs: mobile ? 3500 : undefined,
    indexes: native ? official.plugins : [],
    onLXFailure: (reason) => {
      lxFailure = reason
    },
  })) {
    signal.throwIfAborted()
    const { stream, source, song } = result
    try {
      const input = await openAudio(stream.url, signal, { ...spec, preview: !!stream.preview })
      if (signal.aborted) releaseInput(input)
      signal.throwIfAborted()
      return { input, stream, source, song, lxFailure }
    } catch (error) {
      signal.throwIfAborted()
      if (mobile)
        log(
          'debug',
          'playback',
          '预载候选不可用',
          {
            platform: song.platform,
            source: sourceLabel(source.meta.id),
            quality: stream.quality,
          },
          error,
        )
    }
  }
  throw new Error('预加载失败')
}
function nextForPreload() {
  const { queue, current, mode, playing, loading } = state()
  if (!playing || loading || queue.length < 2 || (mode !== 'loop' && !(mobile && mode === 'shuffle')))
    return
  const index = queue.findIndex((item) => keyOf(item) === keyOf(current))
  if (index < 0) return
  if (mobile && mode === 'shuffle' && preloadJob) {
    const currentPolicy = policy()
    const existing = queue.find((item) => audioKey(item, currentPolicy) === preloadJob?.key)
    if (existing) return existing
  }
  const next = queue[advance(index, queue.length, mode, 1, true)]
  return next && (mobile || remote(next)) ? next : undefined
}

function schedulePrefetch() {
  clearPreloadTimer()
  const next = nextForPreload()
  if (mobile) {
    const { queue, mode, current } = state()
    output.setLoop((mode === 'repeat' || queue.length === 1) && liked(current, queue))
  }
  if (!next) return cancelPreload()
  const key = audioKey(next, policy())
  if (preloadJob?.key === key) return
  cancelPreload()
  const begin = () => {
    preloadTimer = undefined
    if (!mobile) {
      const candidate = nextForPreload()
      if (!candidate || audioKey(candidate, policy()) !== key) return
    }
    const controller = new AbortController()
    const job: PreloadJob = { key, controller, promise: prepareAudio(next, controller.signal) }
    preloadJob = job
    const started = performance.now()
    void job.promise.then(
      (prepared) => {
        if (!controller.signal.aborted)
          log('debug', 'playback', '下一首预载就绪', {
            platform: next.platform,
            source: 'source' in prepared ? sourceLabel(prepared.source.meta.id) : undefined,
            quality: 'stream' in prepared ? prepared.stream.quality : undefined,
            elapsed: performance.now() - started,
          })
      },
      (error) => {
        if (!controller.signal.aborted)
          log(
            'debug',
            'playback',
            '下一首预载失败',
            { platform: next.platform, elapsed: performance.now() - started },
            error,
          )
        if (preloadJob === job) preloadJob = undefined
      },
    )
  }
  if (mobile) begin()
  else preloadTimer = setTimeout(begin, 1000)
}
usePlayer.subscribe((next, prev) => {
  if (!loaded) return
  if ((next.queue !== prev.queue || next.mode !== prev.mode) && output.element instanceof MobilePlayback)
    rememberQueue(next.queue, next.mode)
  if (next.loading || (!next.playing && !mobile)) return
  if (
    next.queue !== prev.queue ||
    next.mode !== prev.mode ||
    next.plugins !== prev.plugins ||
    next.disabled !== prev.disabled ||
    next.lxOnly !== prev.lxOnly ||
    next.lxVipOnly !== prev.lxVipOnly ||
    next.quality !== prev.quality ||
    next.fallback !== prev.fallback
  )
    schedulePrefetch()
})

// Native remote controls and interruptions can change playback while JS is suspended.
function syncMediaElement(el: MobilePlayback) {
  if (!loaded || el !== output.element || el.ended || state().loading || resuming) return
  const active = !el.paused
  if (state().playing === active) {
    if (!active) update({ position: el.currentTime })
    return
  }
  log('debug', 'playback', active ? '系统恢复音频播放' : '系统暂停音频播放', {
    elapsed: el.currentTime * 1000,
  })
  update({ playing: active, position: el.currentTime })
  // Keep a prepared track through a phone call or a lock-screen pause. The
  // subscription still invalidates it if the queue or source policy changes.
  if (active) schedulePrefetch()
}

export function stop() {
  if (state().loading) cancelPlaybackStart()
  if (state().playing || state().loading)
    log('debug', 'playback', state().loading ? '取消加载' : '暂停播放')
  cancelResume()
  operation?.abort()
  output.pause()
  cancelPreload()
  update({ playing: false, loading: false, resolving: undefined })
}
export function toggle() {
  if (resuming) return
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
    const controller = new AbortController()
    resuming = controller
    const element = output.element
    void output
      .resume(controller.signal)
      .then(() => {
        if (controller.signal.aborted || element !== output.element || element.paused) return
        log('debug', 'playback', '继续播放')
        update({ playing: true })
        schedulePrefetch()
      })
      .catch((error) => {
        if (controller.signal.aborted || element !== output.element) return
        output.pause()
        update({ playing: false })
        if (element instanceof MobilePlayback) {
          log('warn', 'playback', '原生播放器恢复失败，保留进度重新加载', {}, error)
          void play(state().current, undefined, true, false, true)
          return
        }
        log('error', 'playback', '恢复播放失败', {}, error)
        notify(error)
      })
      .finally(() => {
        if (resuming === controller) resuming = undefined
      })
  } else void play(state().current)
}
export function seek(value: number) {
  const target = Math.max(0, Math.min(value, state().duration))
  if (loaded) output.seek(target)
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
  if (mobile && mode === 'shuffle' && dir > 0 && preloadJob) {
    const currentPolicy = policy()
    const chosen = queue.find((item) => audioKey(item, currentPolicy) === preloadJob?.key)
    if (chosen) {
      void play(chosen, undefined, false, auto)
      return
    }
  }
  const next = advance(index, queue.length, mode, dir, auto)
  if (next < 0) return
  void play(queue[next], undefined, false, auto)
}
export function quality(level: Quality) {
  if (state().quality === level || state().loading) return
  log('info', 'playback', '调整在线音质', { requested: level })
  prefer({ quality: level })
  if (remote(state().current) && state().playing) void play(state().current, undefined, true)
}
let playbackNumber = 0
export async function play(
  t: Track,
  queue?: Track[],
  keep = false,
  auto = false,
  wholeFile = false,
  restored?: AudioInput,
) {
  const started = performance.now()
  const attempt = ++playbackNumber
  const fields: LogFields = {
    attempt,
    platform: t.platform,
    requested: remote(t) ? state().quality : undefined,
  }
  log(
    'info',
    'playback',
    wholeFile ? '整首缓冲重试' : keep ? '保留进度重新加载' : auto ? '自动切歌' : '开始加载',
    fields,
  )
  if (!restored) beginPlayback(t.title)
  output.wake()
  cancelResume()
  operation?.abort()
  operation = new AbortController()
  const signal = operation.signal
  const activePolicy = policy()
  clearPreloadTimer()
  let readyJob: PreloadJob | undefined
  if (!wholeFile && preloadJob?.key === audioKey(t, activePolicy)) {
    readyJob = preloadJob
    preloadJob = undefined
  } else cancelPreload()
  update({ loading: true, resolving: remote(t) ? { id: keyOf(t), label: '解析中' } : undefined })
  const prev = output.element
  const firstLoad = !loaded
  const start = () =>
    keep ? (prev?.currentTime ?? 0) : firstLoad && keyOf(t) === keyOf(state().current) ? state().position : 0
  const fade = keep ? 0.12 : state().crossfade
  try {
    let el: HTMLAudioElement | MobilePlayback | undefined,
      status = '',
      via = '',
      actualQuality: Quality | undefined,
      notice = '',
      cover = t.cover
    const tried = new Set<string>()
    let lyrics: Promise<Line[]> | undefined
    let preparedItem: Preloaded | undefined
    if (readyJob) {
      const abortReady = () => readyJob?.controller.abort()
      signal.addEventListener('abort', abortReady, { once: true })
      try {
        preparedItem = await readyJob.promise
      } catch {
        // A failed prefetch falls through to a fresh load.
      } finally {
        signal.removeEventListener('abort', abortReady)
      }
      if (signal.aborted && preparedItem) releaseInput(preparedItem.input)
      signal.throwIfAborted()
    }
    if (restored) {
      el = await output.load(restored, signal, start, 0, 0, true)
      log('info', 'playback', '已连接 Android 后台播放器', fields)
    } else if (!remote(t)) {
      if (preparedItem) {
        try {
          el = await output.load(preparedItem.input, signal, start, fade, 0, true)
        } catch (error) {
          signal.throwIfAborted()
          log('warn', 'playback', '本地预载不可用，重新读取', fields, error)
        }
      }
      if (!el) {
        const blob = t.platform === 'local' ? await localBlob(t.id) : await renderTrack(t)
        const input = mobile ? await prepareMobile(blob, signal, { track: t, preview: true }) : blob
        el = await output.load(input, signal, start, fade, 0, true)
      }
    } else {
      const enabled = sources(),
        only = state().lxOnly || (enabled.length > 0 && enabled.every((s) => s.meta.protocol === 'lx'))
      const lx = enabled.filter((s) => s.meta.protocol === 'lx')
      if (only && !lx.length) throw new Error('已设置仅用 LX 播放，请先在音源管理中导入并启用洛雪音源')
      if (!enabled.length) throw new Error('没有启用可用的在线音源')
      let failure = '未找到可用的公开音频，请检查音源或选择其他曲目'
      const skipLX = state().lxVipOnly && t.vip === false && !only
      const lxLast = state().lxVipOnly && t.vip === undefined && !only
      let lxFailure = lx.length && !skipLX && !lxLast ? 'LX 不支持当前平台或音质' : ''
      const preloaded = preparedItem && 'stream' in preparedItem ? preparedItem : undefined
      const results = (async function* () {
        if (preloaded) yield preloaded
        yield* resolveStreams(t, enabled, state().quality, signal, state().fallback, {
          lxOnly: only,
          lxVipOnly: state().lxVipOnly,
          firstBatchTimeoutMs: mobile ? 3500 : undefined,
          indexes: native ? official.plugins : [],
          onAttempt: (s, candidate) => {
            const label = (s.meta.protocol === 'lx' ? 'LX' : names[candidate.platform]) + ' 解析中'
            if (!signal.aborted && state().resolving?.label !== label)
              update({ resolving: { id: keyOf(t), label } })
          },
          onFailure: (source, candidate, quality, error) => {
            log(
              'debug',
              'source',
              '音源未返回完整播放地址',
              { attempt, source: sourceLabel(source.meta.id), platform: candidate.platform, quality },
              error,
            )
          },
          onLXFailure: (reason) => {
            lxFailure = reason
          },
        })
      })()
      for await (const result of results) {
        if (signal.aborted && 'input' in result) releaseInput((result as PreparedAudio).input)
        signal.throwIfAborted()
        const { stream, source, song } = result
        if (tried.has(stream.url)) continue
        const isLX = source.meta.protocol === 'lx'
        const prepared = 'input' in result ? (result as PreparedAudio) : undefined
        // A media-services reset can invalidate a prepared native decoder
        // while the original URL is still playable. Allow one fresh load.
        if (!mobile || !prepared) tried.add(stream.url)
        if (prepared?.lxFailure) lxFailure = prepared.lxFailure
        const candidate = {
          attempt,
          source: sourceLabel(source.meta.id),
          platform: song.platform,
          quality: stream.quality,
        }
        log('debug', 'source', prepared ? '使用预载音频' : '已取得播放地址', {
          ...candidate,
          elapsed: performance.now() - started,
        })
        let decoding = false
        try {
          const input =
            prepared?.input ??
            (wholeFile && !mobile
              ? await media(stream.url, false, 30000, signal)
              : await openAudio(stream.url, signal, {
                  track: t,
                  preview: !!stream.preview,
                  whole: wholeFile,
                }))
          decoding = true
          el = await output.load(input, signal, start, fade, t.duration, !!stream.preview)
          fields.source = candidate.source
          fields.platform = song.platform
          actualQuality = stream.preview ? undefined : stream.quality
          if (stream.preview) log('warn', 'playback', '当前仅有试听片段', candidate)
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
            .catch((error) => {
              if (!signal.aborted)
                log('warn', 'playback', '歌词读取失败', { attempt, platform: song.platform }, error)
              return []
            })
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
          if (mobile && /未取得音频焦点|前台播放服务|ForegroundService/.test(failure)) throw e
          if (mobile && /原生音频|音频时长|预载音频|试听片段/.test(failure)) decoding = true
          if (!signal.aborted)
            log(
              'warn',
              'playback',
              decoding ? '候选音频解码失败' : '候选音频加载失败',
              { ...candidate, elapsed: performance.now() - started },
              e,
            )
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
    log('info', 'playback', '开始播放', {
      ...fields,
      quality: actualQuality,
      elapsed: performance.now() - started,
    })
    const active = el
    const advanceTrack = () => {
      if (state().loading || output.element !== active) return
      move(1, true)
    }
    if (active instanceof MobilePlayback) {
      active.onstate = () => syncMediaElement(active)
      active.onended = () => {
        // A late native transition must not start another song after stop().
        if (state().playing || resuming) advanceTrack()
      }
    } else active.onended = advanceTrack
    active.onerror = () => {
      if (state().loading || output.element !== active) return
      log('error', 'playback', '媒体播放中断', { attempt, platform: t.platform }, active.error?.message)
      if (
        !wholeFile &&
        state().playing &&
        (active instanceof MobilePlayback || (remote(t) && !active.src.startsWith('blob:')))
      ) {
        void play(t, undefined, true, false, true)
        return
      }
      stop()
      notify('解码中断，请重新播放')
    }
    const current = { ...t, duration: t.duration || active.duration }
    update((s) => {
      s.current = current
      s.cover = cover
      s.duration = active.duration
      s.position = active.currentTime
      s.playing = !active.paused
      s.loading = false
      s.status = status
      s.via = via
      s.actualQuality = actualQuality
      s.resolving = undefined
      if (!keep) s.lyrics = []
      if (queue) s.queue = queue
      if (s.record && !restored)
        s.history = [current, ...s.history.filter((x) => keyOf(x) !== loaded)].slice(0, 200)
    })
    if (notice) notify(notice)
    if (!mobile) metadata(current)
    if (active.ended) queueMicrotask(advanceTrack)
    else schedulePrefetch()
    if (firstLoad && !queue && mobile) rememberQueue(state().queue, state().mode)
    if (!guest && state().record && !restored)
      void library.put('history', loaded, current).catch(libraryFailure)
    const generation = ++revision
    void library
      .get<Lyrics>('lyrics', loaded)
      .then(async (saved) => {
        const lines = saved ? parseLyrics(saved) : await lyrics
        if (generation === revision && lines) update({ lyrics: lines })
      })
      .catch(libraryFailure)
  } catch (error) {
    if (signal.aborted) {
      log('debug', 'playback', '播放请求已取消', { attempt, elapsed: performance.now() - started })
      return
    }
    log('error', 'playback', '播放失败', { ...fields, elapsed: performance.now() - started }, error)
    cancelPlaybackStart()
    update({ loading: false, resolving: undefined, playing: !!prev && !prev.paused && !prev.error })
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
    !mobile &&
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
