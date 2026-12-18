import { log } from '../core/diagnostics'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { invokeRequest } from './request'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { register, unregister } from '@tauri-apps/plugin-global-shortcut'
import Database from '@tauri-apps/plugin-sql'
import type { Http, HttpReply, Track } from '../core/source-engine/types'
import { shortcutActions, type ShortcutAction, type Shortcuts } from '../core/shortcuts'
export const native = isTauri()
// iPadOS can present a desktop Safari user agent, including inside WKWebView.
const appleTouch =
  /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
export const ios = native && appleTouch
export const mobile = native && (appleTouch || /Android/i.test(navigator.userAgent))
export const desktop = native && !mobile
export const mac = !appleTouch && /Macintosh|Mac OS X/i.test(navigator.userAgent)
export const http: Http = async (request, signal) => {
  if (!native) throw new Error('在线音源需要在 LumeMusic 桌面端或移动端使用')
  const started = performance.now()
  try {
    const result = await invokeRequest<HttpReply>('http_proxy', { request }, signal)
    const elapsed = performance.now() - started
    if (result.status >= 400 || elapsed >= 3000) {
      log('warn', 'network', result.status >= 400 ? '代理请求返回异常' : '代理请求响应较慢', {
        status: result.status,
        elapsed,
      })
    }
    return result
  } catch (error) {
    if (!signal?.aborted)
      log('warn', 'network', '代理请求失败', { elapsed: performance.now() - started }, error)
    throw error
  }
}
export async function media(url: string, cover = false, timeoutMs?: number, signal?: AbortSignal) {
  if (!native) throw new Error('在线媒体需要原生客户端')
  const bytes = await invokeRequest<ArrayBuffer>('media_bytes', { url, cover, timeoutMs }, signal)
  return mediaBlob(bytes, cover)
}
export function mediaBlob(bytes: ArrayBuffer, cover = false) {
  const start = new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength))
  const head = String.fromCharCode(...start)
  const mime = cover
    ? head.startsWith('RIFF')
      ? 'image/webp'
      : head.includes('PNG')
        ? 'image/png'
        : 'image/jpeg'
    : head.startsWith('fLaC')
      ? 'audio/flac'
      : head.includes('ftyp')
        ? 'audio/mp4'
        : head.startsWith('OggS')
          ? 'audio/ogg'
          : head.startsWith('RIFF')
            ? 'audio/wav'
            : 'audio/mpeg'
  return new Blob([bytes], { type: mime })
}
export async function windowCommand(cmd: 'minimize' | 'toggleMaximize' | 'hide' | 'close') {
  if (desktop) await getCurrentWindow()[cmd]()
}
interface PlaybackDetails {
  trackId: string
  album: string
  duration: number
  elapsed: number
  rate: number
  artwork?: string
}
export async function syncBackgroundPlayback(
  playing: boolean,
  title: string,
  artist: string,
  details?: PlaybackDetails,
) {
  if (mobile) await invoke('playback_state', { playing, title, artist, details: details ?? null })
}
export async function syncLyricNotification(enabled: boolean, text: string) {
  if (mobile) await invoke('lyric_state', { text: enabled ? text : '' })
}
export async function bindFrame(toTray: () => boolean) {
  if (!desktop) return () => {}
  const win = getCurrentWindow()
  const sync = async () => document.documentElement.classList.toggle('is-max', await win.isMaximized())
  await sync()
  const resize = await win.onResized(() => {
    void sync().catch((error) => log('warn', 'app', '窗口状态同步失败', {}, error))
  })
  const close = await win.onCloseRequested((e) => {
    if (toTray()) {
      e.preventDefault()
      void win.hide().catch((error) => log('warn', 'app', '隐藏窗口失败', {}, error))
    }
  })
  return () => {
    resize()
    close()
  }
}
export async function bindMedia(controls: {
  play: () => void
  pause: () => void
  next: () => void
  previous: () => void
  toggle: () => void
  seek: (seconds: number) => void
}) {
  type Command = keyof typeof controls
  let last: { action: Command; native: boolean; time: number } | undefined
  const dispatch = (action: Command, fromNative: boolean, seconds?: number) => {
    // WebKit and MPRemoteCommandCenter can deliver the same headset press.
    const now = performance.now()
    if (last && last.native !== fromNative && now - last.time < 250) {
      const pair = [last.action, action]
      if (
        last.action === action ||
        (pair.includes('toggle') && (pair.includes('play') || pair.includes('pause')))
      )
        return
    }
    last = { action, native: fromNative, time: now }
    if (ios && (action === 'play' || action === 'pause' || action === 'toggle')) {
      const label = action === 'play' ? '播放' : action === 'pause' ? '暂停' : '切换播放状态'
      log('debug', 'playback', (fromNative ? '系统遥控指令 · ' : 'WebKit 媒体指令 · ') + label)
    }
    if (action !== 'seek') controls[action]()
    else if (seconds !== undefined && Number.isFinite(seconds)) controls.seek(seconds)
  }
  const remote = (event: Event) => {
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail as { action?: string; seconds?: number } | undefined
    const action = detail?.action
    if (
      action === 'play' ||
      action === 'pause' ||
      action === 'toggle' ||
      action === 'previous' ||
      action === 'next' ||
      action === 'seek'
    )
      dispatch(action, true, detail?.seconds)
  }
  if (ios) window.addEventListener('lume-media-command', remote)
  const boundActions: MediaSessionAction[] = []
  if (!ios && 'mediaSession' in navigator) {
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => dispatch('play', false)],
      ['pause', () => dispatch('pause', false)],
      ['nexttrack', () => dispatch('next', false)],
      ['previoustrack', () => dispatch('previous', false)],
      ['seekto', (event) => dispatch('seek', false, event.seekTime)],
    ]
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler)
        boundActions.push(action)
      } catch {
        // Some WebViews expose only a subset of Media Session actions.
      }
    }
  }
  const registered: string[] = []
  if (desktop) {
    for (const [key, fn] of Object.entries({
      MediaPlayPause: controls.toggle,
      MediaTrackNext: controls.next,
      MediaTrackPrevious: controls.previous,
    })) {
      try {
        await register(key, (event) => {
          if (event.state === 'Pressed') fn()
        })
        registered.push(key)
      } catch (error) {
        log('warn', 'app', '媒体键注册失败', {}, error)
      }
    }
  }
  return () => {
    window.removeEventListener('lume-media-command', remote)
    for (const action of boundActions) navigator.mediaSession.setActionHandler(action, null)
    if (registered.length) void unregister(registered)
  }
}
export type ShortcutFailure = { action: ShortcutAction; shortcut: string; error: string }
let shortcutKeys: string[] = []
let shortcutQueue: Promise<ShortcutFailure[]> = Promise.resolve([])
let shortcutsSuspended = false
let shortcutCapture: ((shortcut: string) => void) | undefined
export function suspendShortcuts(value: boolean) {
  shortcutsSuspended = value
}
export function setShortcutCapture(handler: ((shortcut: string) => void) | undefined) {
  shortcutCapture = handler
}
export function bindPlaybackShortcuts(
  shortcuts: Shortcuts,
  controls: { toggle: () => void; next: () => void; previous: () => void },
) {
  if (!desktop) return Promise.resolve<ShortcutFailure[]>([])
  const apply = async (): Promise<ShortcutFailure[]> => {
    for (const shortcut of shortcutKeys) {
      try {
        await unregister(shortcut)
      } catch (error) {
        log('warn', 'app', '撤销快捷键失败', {}, error)
      }
    }
    shortcutKeys = []
    const handlers: Record<ShortcutAction, () => void> = {
      play: controls.toggle,
      previous: controls.previous,
      next: controls.next,
    }
    const failures: ShortcutFailure[] = []
    const seen = new Set<string>()
    for (const action of shortcutActions) {
      const shortcut = shortcuts[action]?.trim()
      if (!shortcut) continue
      if (seen.has(shortcut)) {
        failures.push({ action, shortcut, error: '与其他操作使用了相同的快捷键' })
        continue
      }
      seen.add(shortcut)
      try {
        // Remove a stale registration left by a previous page or dev reload.
        try {
          await unregister(shortcut)
        } catch {
          // Not registered yet.
        }
        await register(shortcut, (event) => {
          if (event.state !== 'Pressed') return
          if (shortcutsSuspended) shortcutCapture?.(shortcut)
          else handlers[action]()
        })
        shortcutKeys.push(shortcut)
      } catch (error) {
        log('warn', 'app', '快捷键注册失败', {}, error)
        failures.push({
          action,
          shortcut,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return failures
  }
  shortcutQueue = shortcutQueue.catch(() => []).then(apply)
  return shortcutQueue
}
export const metadata = (t: Track, artwork?: string) => {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist,
      album: t.album,
      artwork: artwork ? [{ src: artwork, type: 'image/jpeg', sizes: '384x384' }] : [],
    })
  } catch (error) {
    log('warn', 'playback', '系统媒体信息更新失败', {}, error)
  }
}
let connection: Promise<Database> | undefined
async function sql() {
  const db = await Database.load('sqlite:lumemusic.db')
  for (const table of ['playlists', 'history', 'favorites', 'plugins', 'settings', 'lyrics']) {
    await db.execute(
      'CREATE TABLE IF NOT EXISTS ' +
        table +
        ' (id TEXT PRIMARY KEY, payload TEXT NOT NULL, changed INTEGER NOT NULL)',
    )
  }
  return db
}
const AUDIO_STORE = 'audio'
const BLOBS_DATABASE = 'lumemusic-media'
const LEGACY_BLOBS_DATABASE = 'glassmusic-media'
function openAudioDatabase(name: string, version?: number) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(AUDIO_STORE))
        request.result.createObjectStore(AUDIO_STORE)
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}
function countAudio(db: IDBDatabase) {
  return new Promise<number>((resolve, reject) => {
    const request = db.transaction(AUDIO_STORE).objectStore(AUDIO_STORE).count()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
function readAudio(db: IDBDatabase) {
  return new Promise<[IDBValidKey, unknown][]>((resolve, reject) => {
    const entries: [IDBValidKey, unknown][] = []
    const request = db.transaction(AUDIO_STORE).objectStore(AUDIO_STORE).openCursor()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) {
        resolve(entries)
        return
      }
      entries.push([cursor.key, cursor.value])
      cursor.continue()
    }
  })
}
function writeAudio(db: IDBDatabase, entries: [IDBValidKey, unknown][]) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(AUDIO_STORE, 'readwrite')
    const store = transaction.objectStore(AUDIO_STORE)
    for (const [key, value] of entries) store.put(value, key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })
}
async function migrateAudioDatabase(current: IDBDatabase) {
  if ((await countAudio(current)) > 0) return
  if ('databases' in indexedDB) {
    const databases = await indexedDB.databases()
    if (!databases.some((db) => db.name === LEGACY_BLOBS_DATABASE)) return
  }
  const legacy = await openAudioDatabase(LEGACY_BLOBS_DATABASE)
  let copied = false
  try {
    if (!legacy.objectStoreNames.contains(AUDIO_STORE)) return
    const entries = await readAudio(legacy)
    if (!entries.length) return
    await writeAudio(current, entries)
    copied = true
  } finally {
    legacy.close()
  }
  if (copied)
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(LEGACY_BLOBS_DATABASE)
      request.onsuccess = request.onerror = request.onblocked = () => resolve()
    })
}
async function openBlobs() {
  const current = await openAudioDatabase(BLOBS_DATABASE, 1)
  try {
    await migrateAudioDatabase(current)
  } catch (error) {
    log('error', 'library', '本地音乐索引迁移失败', {}, error)
  }
  return current
}
const blobs = openBlobs()
export async function localBlob(id: string, file?: File) {
  const db = await blobs
  return new Promise<File>((resolve, reject) => {
    const tx = db.transaction('audio', file ? 'readwrite' : 'readonly')
    const store = tx.objectStore('audio')
    const request = file ? store.put(file, id) : store.get(id)
    tx.oncomplete = () => {
      const result: unknown = file ?? request.result
      if (result instanceof File) resolve(result)
      else reject(new Error('本地文件丢失，请重新导入'))
    }
    tx.onabort = () => reject(tx.error)
  })
}
type Table = 'playlists' | 'history' | 'favorites' | 'plugins' | 'settings' | 'lyrics'
const localKey = (table: Table) => 'lumemusic-' + table
function localValues<T>(table: Table): Record<string, T> {
  const key = localKey(table)
  const current = localStorage.getItem(key)
  if (current !== null) return JSON.parse(current) as Record<string, T>
  const legacy = localStorage.getItem('glass-' + table)
  if (legacy === null) return {}
  localStorage.setItem(key, legacy)
  localStorage.removeItem('glass-' + table)
  return JSON.parse(legacy) as Record<string, T>
}
export const library = {
  async get<T>(table: Table, id: string): Promise<T | undefined> {
    if (!native) {
      return localValues<T>(table)[id]
    }
    const db = await (connection ??= sql())
    const entries = await db.select<{ payload: string }[]>(
      'SELECT payload FROM ' + table + ' WHERE id=?',
      [id],
    )
    return entries.length ? (JSON.parse(entries[0].payload) as T) : undefined
  },
  async read<T>(table: Table): Promise<T[]> {
    if (!native) return Object.values(localValues<T>(table)).reverse()
    const db = await (connection ??= sql())
    const result = await db.select<{ payload: string }[]>(
      'SELECT payload FROM ' +
        table +
        ' ORDER BY changed DESC LIMIT ' +
        (table === 'history' ? 200 : 10000),
    )
    return result.map((r) => JSON.parse(r.payload) as T)
  },
  async put<T>(table: Table, id: string, data: T | null) {
    if (!native) {
      const saved = localValues<T>(table)
      delete saved[id]
      if (data !== null) Object.defineProperty(saved, id, { value: data, enumerable: true })
      localStorage.setItem(localKey(table), JSON.stringify(saved))
      return
    }
    const db = await (connection ??= sql())
    if (data === null) await db.execute('DELETE FROM ' + table + ' WHERE id=?', [id])
    else
      await db.execute('INSERT OR REPLACE INTO ' + table + '(id,payload,changed) VALUES (?,?,?)', [
        id,
        JSON.stringify(data),
        Date.now(),
      ])
  },
}
