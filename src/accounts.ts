import { log } from './core/diagnostics'
import { create } from 'zustand'
import { native } from './adapters/platform'
import { openPlatform, platformLists, platformLogin, type Profile } from './adapters/sites'
import { importPlaylist } from './core/playlist/importer'
import { message, names, type Platform } from './core/source-engine/types'
import { notify, official, profileId, savePlaylist, state, stop } from './store'
interface Session {
  open: boolean
  summary: string
  busy: boolean
  logged?: boolean
  account?: string
  nickname?: string
  avatar?: string
  revision?: number
  synced?: string[]
  checking?: boolean
  problem?: string
}
export const useSites = create<Partial<Record<Platform, Session>>>(() => ({}))
const watched = new Map<
  Platform,
  {
    seen: Set<string>
    running: boolean
    timer?: ReturnType<typeof setTimeout>
    force: boolean
    owner: number
  }
>()
function set(p: Platform, summary: string, busy = false, open = true) {
  useSites.setState({ [p]: { ...useSites.getState()[p], open, summary, busy } })
}
function applyProfile(p: Platform, profile: Profile) {
  const current = useSites.getState()[p]
  const identity = profile.account || profile.nickname || profile.avatar
  const previous = current?.account || current?.nickname || current?.avatar
  const changed = current?.logged !== profile.logged || previous !== identity
  if (changed) {
    watched.get(p)?.seen.clear()
    if (profile.logged || current?.logged)
      log('info', 'account', profile.logged ? '已识别登录状态' : '账号已退出', { platform: p })
  }
  useSites.setState({
    [p]: {
      open: current?.open ?? false,
      summary: current?.summary ?? '',
      busy: current?.busy ?? false,
      revision: (current?.revision ?? 0) + Number(changed),
      synced: changed ? [] : current?.synced,
      checking: false,
      problem: undefined,
      ...profile,
    },
  })
}
export async function restoreProfile(p: Platform, force = false) {
  const current = useSites.getState()[p]
  if (!native || current?.checking || (!force && current?.logged !== undefined)) return
  if (watched.has(p)) {
    await scan(p)
    return
  }
  useSites.setState({
    [p]: { open: false, busy: false, summary: '', ...current, checking: true, problem: undefined },
  })
  try {
    const profile = await platformLogin(p, true)
    if (!watched.has(p)) applyProfile(p, profile)
  } catch (error) {
    log('warn', 'account', '恢复平台会话失败', { platform: p }, error)
    if (!watched.has(p))
      useSites.setState({ [p]: { ...useSites.getState()[p], checking: false, problem: message(error) } })
  }
}
export async function visit(p: Platform, id?: string) {
  try {
    await openPlatform(p, id)
    if (id) stop()
    const entry = watched.get(p)
    if (!entry) {
      set(p, '已打开登录窗口，请在网页中登录，成功后会自动提示')
      watched.set(p, { seen: new Set(), running: false, force: false, owner: profileId() })
      void scan(p)
    } else if (!id) void scan(p)
  } catch (error) {
    log('warn', 'account', '打开平台网页失败', { platform: p }, error)
    notify(error)
  }
}
export async function scan(p: Platform, force = false) {
  const observer = watched.get(p)
  if (!native || !observer) return
  if (observer.owner !== profileId()) {
    clearTimeout(observer.timer)
    watched.delete(p)
    set(p, '资料库已切换，请重新打开平台页面', false, false)
    return
  }
  if (force) observer.force = true
  if (observer.running) return
  clearTimeout(observer.timer)
  observer.running = true
  try {
    let logged: boolean | undefined
    const ids = await platformLists(p)
    if (ids === null) {
      watched.delete(p)
      set(p, '网页已关闭，登录状态由平台管理', false, false)
      useSites.setState({ [p]: { ...useSites.getState()[p], checking: false } })
      await restoreProfile(p, true)
      return
    }
    try {
      const profile = await platformLogin(p)
      logged = profile.logged
      const previous = useSites.getState()[p]?.logged
      applyProfile(p, profile)
      if (logged && previous !== true) {
        set(p, '已登录', false, true)
        notify(names[p] + ' · 登录成功，返回「发现音乐」查看专属推荐')
      } else if (!logged && previous === true) {
        notify(names[p] + ' · 已退出登录')
      }
    } catch (error) {
      log('warn', 'account', '登录状态检测失败', { platform: p }, error)
      return
    }
    if (!logged) {
      set(p, '登录后进入「我的音乐」或「我的歌单」')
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
      if (!observer.seen.size || manual) set(p, '已登录，进入「我的音乐」或「我的歌单」等待页面展示歌单')
      return
    }
    if (manual) {
      observer.seen.clear()
      observer.force = false
    }
    const hidden = new Set(state().hiddenSyncedLists)
    const pending = ids.filter(
      (id) => !observer.seen.has(id) && (manual || !hidden.has('sync:' + p + ':' + id)),
    )
    if (!pending.length) return
    let saved = 0,
      failed = 0
    for (const [i, playlistId] of pending.entries()) {
      if (observer.owner !== profileId()) break
      if (!manual && !state().autoSync) break
      set(p, '正在同步 ' + (i + 1) + ' / ' + pending.length, true)
      try {
        await importPlaylist(
          { platform: p, playlistId },
          official.reader,
          (list) => savePlaylist({ ...list, id: 'sync:' + list.id }, !manual, observer.owner),
          () => {},
        )
        if (state().hiddenSyncedLists.includes('sync:' + p + ':' + playlistId)) continue
        const current = useSites.getState()[p]
        const synced = [...new Set([...(current?.synced ?? []), 'sync:' + p + ':' + playlistId])]
        useSites.setState({ [p]: { ...current, synced } })
        saved++
      } catch (error) {
        log('warn', 'account', '读取平台歌单失败', { platform: p }, error)
        failed++
      }
      observer.seen.add(playlistId)
    }
    log(failed ? 'warn' : 'info', 'account', '平台歌单同步完成', {
      platform: p,
      count: saved + failed,
      failed,
    })
    const result =
      '已同步 ' + saved + ' 个歌单' + (failed ? '，' + failed + ' 个无法读取，可手动重试' : '')
    set(p, result)
    notify(names[p] + ' · ' + result)
  } catch (error) {
    log('warn', 'account', '同步平台信息失败', { platform: p }, error)
    set(p, message(error))
  } finally {
    observer.running = false
    if (watched.get(p) === observer) observer.timer = setTimeout(() => void scan(p), 4000)
  }
}
