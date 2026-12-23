import { invoke, isTauri } from '@tauri-apps/api/core'
import { cloudApi, seal, unseal, type Session } from '../core/cloud-protocol'
import type { Collection } from '../core/cloud-library'

const local = 'http://127.0.0.1:8787'
export const serverIp = '103.185.249.95'
// Browser-only development uses an isolated test service and separate key derivation.
export const defaultServer =
  import.meta.env.DEV && typeof window !== 'undefined' && !isTauri() ? local : 'https://' + serverIp
export const api = cloudApi(async (server, action, data, token) => {
  if (server !== defaultServer) throw Error('同步服务器地址不匹配')
  const body = JSON.stringify(data)
  if (isTauri()) return invoke<[number, string]>('cloud_request', { server, action, body, token })
  if (!import.meta.env.DEV || server !== local) throw Error('请使用 LumeMusic 客户端登录')
  const response = await fetch(local + '/v1/' + action, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(35000),
  })
  return [response.status, await response.text()]
})

export interface Cached {
  rev: number
  base: Collection
  current: Collection
}
let database: Promise<IDBDatabase> | undefined
function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('lumemusic-cloud-v1', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('profiles')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  }))
}
async function read<T>(id: string) {
  const db = await open()
  return new Promise<T | undefined>((resolve, reject) => {
    const req = db.transaction('profiles').objectStore('profiles').get(id)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function write(id: string, value?: unknown) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('profiles', 'readwrite')
    const store = tx.objectStore('profiles')
    if (value === undefined) store.delete(id)
    else store.put(value, id)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}
const identity = (s: Session) => s.server + '/' + s.name
export async function saveCache(s: Session, data: Cached) {
  await write(identity(s), await seal(s.key, 'cache', data))
}
export async function loadCache(s: Session) {
  const vault = await read<string>(identity(s))
  if (vault) return (await unseal(s.key, 'cache', vault)) as Cached
}
// IndexedDB structured-clones a non-exportable CryptoKey only on trusted devices.
// Signing out removes the key and bearer. Offline edits stay encrypted until next login.
export async function remember(s?: Session) {
  if (!s) return write('active')
  const { key, ...auth } = s
  await write('active', { key, vault: await seal(key, 'session', auth) })
}
export async function resume() {
  const saved = await read<{ key: CryptoKey; vault: string }>('active')
  if (!saved) return
  const auth = (await unseal(saved.key, 'session', saved.vault)) as Omit<Session, 'key'>
  if (auth.server !== defaultServer) {
    await remember()
    throw Error('同步服务器已变更，请重新登录')
  }
  return { ...auth, key: saved.key }
}
