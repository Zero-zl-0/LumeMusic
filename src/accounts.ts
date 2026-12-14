import { create } from 'zustand'
import { desktop } from './adapters/platform'
import { openPlatform, platformLists } from './adapters/sites'
import { importPlaylist } from './core/playlist/importer'
import { message, names, type Platform } from './core/source-engine/types'
import { notify, official, savePlaylist, state, stop } from './store'
interface Session {
  open: boolean
  summary: string
  busy: boolean
}
export const useSites = create<Partial<Record<Platform, Session>>>(() => ({}))
const watched = new Map<
  Platform,
  { seen: Set<string>; running: boolean; timer?: ReturnType<typeof setTimeout>; force: boolean }
>()
function set(p: Platform, summary: string, busy = false, open = true) {
  useSites.setState({ [p]: { open, summary, busy } })
}
export async function visit(p: Platform, id?: string) {
  try {
    await openPlatform(p, id)
    if (id) stop()
    const entry = watched.get(p)
    if (!entry) {
      set(p, '已打开平台网页，请在网页内登录')
      watched.set(p, { seen: new Set(), running: false, force: false })
      void scan(p)
    } else if (!id) void scan(p)
  } catch (error) {
    notify(error)
  }
}
export async function scan(p: Platform, force = false) {
  const observer = watched.get(p)
  if (!desktop || !observer) return
  if (force) observer.force = true
  if (observer.running) return
  clearTimeout(observer.timer)
  observer.running = true
  try {
    const ids = await platformLists(p)
    if (ids === null) {
      watched.delete(p)
      set(p, '网页已关闭，登录状态由平台管理', false, false)
      return
    }
    const manual = observer.force
    if (!manual && !state().autoSync) {
      set(p, '自动同步已关闭，可手动同步')
      return
    }
    if (state().disabled.includes(p)) {
      set(p, '请先启用对应的内置音源')
      return
    }
    if (!ids.length) {
      if (!observer.seen.size || manual) set(p, '登录后进入「我的音乐」或「我的歌单」，等待页面展示歌单')
      return
    }
    if (manual) {
      observer.seen.clear()
      observer.force = false
    }
    const pending = ids.filter((id) => !observer.seen.has(id))
    if (!pending.length) return
    let saved = 0,
      failed = 0
    for (const [i, playlistId] of pending.entries()) {
      if (!manual && !state().autoSync) break
      set(p, '正在同步 ' + (i + 1) + ' / ' + pending.length, true)
      try {
        await importPlaylist(
          { platform: p, playlistId },
          official.reader,
          async (list) => savePlaylist({ ...list, id: 'sync:' + list.id }),
          () => {},
        )
        saved++
      } catch {
        failed++
      }
      observer.seen.add(playlistId)
    }
    const result =
      '已同步 ' + saved + ' 个歌单' + (failed ? '，' + failed + ' 个无法读取，可手动重试' : '')
    set(p, result)
    notify(names[p] + ' · ' + result)
  } catch (error) {
    set(p, message(error))
  } finally {
    observer.running = false
    if (watched.get(p) === observer) observer.timer = setTimeout(() => void scan(p), 4000)
  }
}
