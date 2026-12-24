import { create } from 'zustand'
import { api, defaultServer, loadCache, remember, resume, saveCache } from './adapters/cloud'
import { ApiError, type Session } from './core/cloud-protocol'
import {
  emptyCollection,
  equal,
  mergeCollection,
  snapshot,
  withLocal,
  type Collection,
} from './core/cloud-library'
import { collection, state, switchCollection, usePlayer } from './store'
import { watchPlayback } from './playback-session'

interface Status {
  name?: string
  server?: string
  busy: boolean
  message: string
  problem: boolean
}
export const useCloud = create<Status>(() => ({ busy: true, message: '', problem: false }))
const show = useCloud.setState
type Account = { session: Session; base: Collection; rev: number }
let active: Account | undefined
let timer: ReturnType<typeof setTimeout>
let pending = Promise.resolve()
let changes = 0
function report(error: unknown) {
  const safe = error instanceof Error && error.name === 'Error' && /^[\u4e00-\u9fa5]/.test(error.message)
  show({ problem: true, message: safe ? error.message : '同步失败，请检查网络、服务器及本机存储' })
}
function persist(a: Account) {
  const data = { current: collection(), base: a.base, rev: a.rev }
  const job = pending.then(() => saveCache(a.session, data))
  pending = job.catch(report)
  return job
}
function schedule() {
  clearTimeout(timer)
  timer = setTimeout(() => void sync(), 1800)
}
usePlayer.subscribe((s, prev) => {
  if (
    !active ||
    (s.history === prev.history &&
      s.playlists === prev.playlists &&
      s.favorites === prev.favorites &&
      s.searches === prev.searches &&
      s.hiddenSyncedLists === prev.hiddenSyncedLists)
  )
    return
  changes++
  void persist(active)
  schedule()
})

async function attach(session: Session, importGuest: boolean, restore = false) {
  const saved = await loadCache(session)
  const a = { session, base: saved?.base ?? emptyCollection(), rev: saved?.rev ?? 0 }
  let current = saved?.current ?? emptyCollection()
  if (!restore) {
    const remote = await api.pull(session, a.rev)
    if (remote) {
      current = withLocal(mergeCollection(a.base, snapshot(current), remote.data), current)
      a.rev = remote.rev
      a.base = remote.data
    }
  }
  await switchCollection((guest) => {
    if (!importGuest) return current
    return withLocal(mergeCollection(emptyCollection(), snapshot(current), snapshot(guest)), current)
  }, !restore)
  active = a
  show({ name: session.name, server: session.server })
  await watchPlayback(session)
  await persist(a)
}

async function reconcile(a: Account) {
  for (let i = 0; i < 3; i++) {
    const remote = await api.pull(a.session, a.rev)
    if (remote) {
      await switchCollection((local) => {
        const merged = mergeCollection(a.base, snapshot(local), remote.data)
        a.base = remote.data
        a.rev = remote.rev
        return withLocal(merged, local)
      })
    }
    const version = changes
    const data = snapshot(collection())
    const dirty = !equal(a.base, data)
    if (dirty) {
      try {
        a.rev = await api.push(a.session, a.rev, data)
        a.base = data
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) continue
        throw e
      }
    }
    if (dirty || remote) await persist(a)
    if (version === changes) {
      show({ message: '已同步 · ' + new Date().toLocaleTimeString(), problem: false })
      return
    }
  }
  schedule()
  show({ message: '有新修改，正在重试' })
}

async function detach() {
  const a = active
  if (!a) return
  await remember()
  await persist(a)
  clearTimeout(timer)
  active = undefined
  await switchCollection(undefined, true)
  await watchPlayback()
  show({ name: undefined, server: undefined, message: '已切回本机资料库', problem: false })
}
async function run(task: () => Promise<void>) {
  if (useCloud.getState().busy) return
  show({ busy: true, problem: false, message: '正在连接…' })
  try {
    await task()
  } catch (e) {
    if (active && e instanceof ApiError && e.status === 401) {
      try {
        await detach()
      } catch (err) {
        report(err)
        return
      }
    }
    report(e)
  } finally {
    show({ busy: false })
  }
}
export function sync() {
  const a = active
  if (!a) return
  if (useCloud.getState().busy) {
    schedule()
    return
  }
  return run(() => reconcile(a))
}
export function signIn(
  name: string,
  password: string,
  invitation: string | undefined,
  importGuest: boolean,
  trust: boolean,
) {
  if (active || !state().ready) return
  return run(async () => {
    const s = await api.login(defaultServer, name.trim().toLowerCase(), password, invitation?.trim())
    try {
      await attach(s, importGuest)
      await remember(trust ? s : undefined)
    } catch (e) {
      if (!active) void api.logout(s).catch(() => {})
      throw e
    }
    await reconcile(active!)
  })
}
export function signOut(all = false) {
  const a = active
  if (!a) return
  return run(async () => {
    let failed = false
    try {
      await reconcile(a)
    } catch {
      failed = true
    }
    await detach()
    try {
      await api.logout(a.session, all)
      if (failed) show({ message: '未完成同步，改动已加密保留，下次登录后重试', problem: true })
    } catch {
      show({ message: '已在本机退出，未能确认服务器撤销会话', problem: true })
    }
  })
}
export async function startCloud() {
  try {
    const s = await resume()
    if (s && s.expires > Date.now()) await attach(s, false, true)
    else if (s) await remember()
  } catch (e) {
    report(e)
  } finally {
    if (!active) await watchPlayback()
    show({ busy: false })
  }
  const refresh = () => {
    if (!document.hidden) void sync()
  }
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('online', refresh)
  setInterval(refresh, 60000)
  refresh()
}
