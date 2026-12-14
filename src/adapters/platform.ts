import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { register, unregister } from '@tauri-apps/plugin-global-shortcut'
import Database from '@tauri-apps/plugin-sql'
import type { Http, HttpReply, Track } from '../core/source-engine/types'
export const native = isTauri()
export const desktop = native && !/Android|iPhone|iPad/i.test(navigator.userAgent)
export const http: Http = async (request) => {
  if (!native) throw new Error('在线音源需要在 LumeMusic 桌面端或移动端使用')
  return invoke<HttpReply>('http_proxy', { request })
}
export async function media(url: string, cover = false, timeoutMs?: number) {
  if (!native) throw new Error('在线媒体需要原生客户端')
  const bytes = await invoke<ArrayBuffer>('media_bytes', { url, cover, timeoutMs })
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
export async function bindFrame(toTray: () => boolean) {
  if (!desktop) return () => {}
  const win = getCurrentWindow()
  const sync = async () => document.documentElement.classList.toggle('is-max', await win.isMaximized())
  await sync()
  const resize = await win.onResized(() => {
    void sync().catch(console.warn)
  })
  const close = await win.onCloseRequested((e) => {
    if (toTray()) {
      e.preventDefault()
      void win.hide().catch(console.warn)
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
}) {
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', controls.play)
    navigator.mediaSession.setActionHandler('pause', controls.pause)
    navigator.mediaSession.setActionHandler('nexttrack', controls.next)
    navigator.mediaSession.setActionHandler('previoustrack', controls.previous)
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
        console.warn('媒体键注册失败', key, error)
      }
    }
  }
  return () => {
    if (registered.length) void unregister(registered)
  }
}
export const metadata = (t: Track) => {
  if ('mediaSession' in navigator)
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist,
      album: t.album,
    })
}
let connection: Promise<Database> | undefined
async function sql() {
  const db = await Database.load('sqlite:glassmusic.db')
  for (const table of ['playlists', 'history', 'favorites', 'plugins', 'settings', 'lyrics']) {
    await db.execute(
      'CREATE TABLE IF NOT EXISTS ' +
        table +
        ' (id TEXT PRIMARY KEY, payload TEXT NOT NULL, changed INTEGER NOT NULL)',
    )
  }
  return db
}
const blobs = new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('glassmusic-media', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('audio')
  req.onerror = () => reject(req.error)
  req.onsuccess = () => resolve(req.result)
})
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
export const library = {
  async get<T>(table: Table, id: string): Promise<T | undefined> {
    if (!native) {
      const values = JSON.parse(localStorage.getItem('glass-' + table) ?? '{}') as Record<string, T>
      return values[id]
    }
    const db = await (connection ??= sql())
    const entries = await db.select<{ payload: string }[]>(
      'SELECT payload FROM ' + table + ' WHERE id=?',
      [id],
    )
    return entries.length ? (JSON.parse(entries[0].payload) as T) : undefined
  },
  async read<T>(table: Table): Promise<T[]> {
    if (!native)
      return Object.values(
        JSON.parse(localStorage.getItem('glass-' + table) ?? '{}') as Record<string, T>,
      ).reverse()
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
      const key = 'glass-' + table
      const saved = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, T>
      delete saved[id]
      if (data !== null) Object.defineProperty(saved, id, { value: data, enumerable: true })
      localStorage.setItem(key, JSON.stringify(saved))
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
